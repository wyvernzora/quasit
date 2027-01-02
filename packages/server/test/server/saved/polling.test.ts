import { setTimeout as sleep } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import type { Sender } from "@quasit/api";
import {
  listSavedRuns,
  pollAutomation,
  readPoll,
  readSavedRun,
  readSavedAutomationStates,
  stopPoll,
} from "@quasit/api/internal";
import type { JsonObject } from "@quasit/core";

import { serveMcp } from "../../../../driver-mcp/test/mcp-server.js";
import { keepPolling } from "../../../dist/server/saved/polling.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { refusalOf, there } from "../../support/saved/api.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { changed, commandId, published, saved } from "../../support/saved/commands.js";
import { polledInstallation } from "../../support/saved/polling.js";
import { takingItems } from "../../support/saved/starting.js";
import { endLockSession, openedServer, ownDatabase } from "../../support/server/saved.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 120_000 });

const patience = { timeout: 20_000, interval: 50 };
const unavailable = { status: 503, code: "unavailable" };

const source = `import type { Context } from "./types.js";
export default async ({ cursor = 0 }: any, { tools }: Context): Promise<any> => tools.take({ after: cursor });
`;
const tasks = [
  {
    ...createTask("watch", source, [{ alias: "take", select: "box/take" }]),
    outputSchemaText: '{"type":"object","properties":{"items":{"type":"array"}}}',
  },
  { ...createTask("handle", "export default (input: any) => input;\n"), ...takingItems },
  createTask("notify", "export default (notice: any) => notice;\n"),
];

/** A server on loopback with letters, of which its tool `take` answers those after a count once `onTake` has settled. */
async function letterBox() {
  const box = { letters: [] as JsonObject[], taken: [] as unknown[], onTake: () => Promise.resolve() };
  const schema = { type: "object" } as const;
  const take = {
    definition: { name: "take", description: "", inputSchema: schema, outputSchema: schema },
    call: async ({ after }: JsonObject) => {
      box.taken.push(after);
      await box.onTake();
      const items = box.letters.slice(Number(after));
      return { content: [], structuredContent: { items, cursor: Number(after) + items.length } };
    },
  };
  const { url } = await serveMcp([take]);
  return Object.assign(box, { url });
}

const watching = (automationId: string, enabled: boolean) => [{ op: "switchAutomation", automationId, enabled }];

/** Have a server poll the box each second and tell of each failure. Answers the ID of the automation. */
async function watched(via: Sender, address: string) {
  const box = { op: "setConnection", name: "box", driver: "mcp", address, auth: null, tools: "all" };
  await changed(via, [box]);
  const draft = await saved(via, tasks);
  await published(via);
  const idOf = (name: string) => there(draft.tasks.find(({ taskId }) => taskId === taskIdOf(name))).taskId;
  const producer = { kind: "poll", taskId: idOf("watch"), everyMs: 1_000, settings: {} };
  await changed(via, [
    { op: "setAutomation", name: "letters", enabled: true, taskId: idOf("handle"), producer },
    { op: "setServer", limits: {}, captureConversation: true, maxSessions: null, failureTaskId: idOf("notify") },
  ]);
  return there((await readSavedAutomationStates({ via })).automations[0]).automationId;
}

/** A request to poll the automation, by somebody who has just read. */
async function polled(via: Sender, automationId: string) {
  const { actionGeneration } = there((await readSavedAutomationStates({ via })).automations[0]);
  return pollAutomation(automationId, { requestId: await commandId(via), actionGeneration }, { via });
}

/** Until the runs that the polls started were given these items, one each. */
const untilHandled = (via: Sender, items: readonly JsonObject[]) =>
  vi.waitFor(async () => {
    const { runs } = await listSavedRuns({ task: "handle" }, { via });
    const given: unknown[] = [];
    for (const { runId } of runs) {
      given.push((await readSavedRun(runId, { via })).tree.calls[0]?.output);
    }
    expect(given.toReversed()).toEqual(items.map(item => ({ items: [item] })));
    return runs;
  }, patience);

const polls = async (db: Queryable) =>
  (
    await db.query(
      `SELECT decision_id AS id, disposition, stop_requested AS "isToStop" FROM quasit_poll_attempt ORDER BY reserved_at`,
    )
  ).rows as {
    readonly id: string;
    readonly disposition: string | null;
    readonly isToStop: boolean;
  }[];

it("starts one run with each item, from where the poll before it ended, and tells at once of a source that fails", async () => {
  const { url } = await ownDatabase();
  const box = await letterBox();
  const first = await openedServer(url);
  const automationId = await watched(first.via, box.url);
  box.letters.push({ nth: 1 });
  await expect.poll(() => box.taken.filter(after => after === 1).length, patience).toBeGreaterThan(1);
  await untilHandled(first.via, [{ nth: 1 }]);

  await changed(first.via, watching(automationId, false));
  box.letters.push({ nth: 2 });
  const { decisionId } = (await polled(first.via, automationId)).result;
  const [second] = await untilHandled(first.via, [{ nth: 1 }, { nth: 2 }]);
  const told = { decisionId, automationId, disposition: "admitted", runId: there(second).runId };
  expect(await readPoll(decisionId, { via: first.via })).toEqual(told);

  box.onTake = () => Promise.reject(new Error("Not today"));
  await polled(first.via, automationId);
  // What waits for no word of it is looked for once a minute.
  const notices = async () => (await listSavedRuns({ origin: "failure" }, { via: first.via })).runs;
  await expect.poll(notices, patience).toHaveLength(1);

  box.onTake = () => Promise.resolve();
  await changed(first.via, watching(automationId, true));
  expect(await first.server.close()).toEqual({ status: "stopped" });
  box.letters.push({ nth: 3 });
  const { via } = await openedServer(url);
  await untilHandled(via, [{ nth: 1 }, { nth: 2 }, { nth: 3 }]);
  expect(box.taken.at(-1)).toBeGreaterThan(1);
});

it("ends a poll that waits as it closes, and gets its item once after that", async () => {
  const { url, db } = await ownDatabase();
  const box = await letterBox();
  const first = await openedServer(url, { graceMs: 0 });
  box.letters.push({ nth: 1 });
  box.onTake = () => new Promise(() => undefined);
  await watched(first.via, box.url);
  await expect.poll(() => box.taken, patience).toEqual([0]);
  const closesAt = performance.now();
  expect(await first.server.close()).toEqual({ status: "stopped" });
  expect(performance.now() - closesAt).toBeLessThan(8_000);
  expect(await polls(db)).toMatchObject([{ disposition: "cancelled" }]);

  box.onTake = () => Promise.resolve();
  const { via } = await openedServer(url);
  await expect.poll(() => box.taken.at(-1), patience).toBe(1);
  await untilHandled(via, [{ nth: 1 }]);
});

it("decides nothing of a poll once the lock is lost or while held, and lets go of it as soon as it can", async () => {
  const { url, db } = await ownDatabase();
  const box = await letterBox();
  const first = await openedServer(url);
  box.letters.push({ nth: 1 });
  const answered = Promise.withResolvers<undefined>();
  box.onTake = () => answered.promise;
  const automationId = await watched(first.via, box.url);
  await expect.poll(() => box.taken, patience).toEqual([0]);
  expect((await db.query(endLockSession)).rowCount).toBe(1);
  await first.server.lost;
  answered.resolve(undefined);
  const closesAt = performance.now();
  await first.server.close().catch(() => undefined);
  expect(performance.now() - closesAt).toBeLessThan(8_000);
  expect(first.log).toContainEqual(expect.objectContaining({ msg: "poll not decided" }));
  expect(box.taken).toEqual([0]);
  const { id } = there((await polls(db))[0]);
  expect(await polls(db)).toEqual([{ id, disposition: null, isToStop: false }]);

  const held = await openedServer(url, { hold: true });
  expect(await refusalOf(polled(held.via, automationId))).toEqual(unavailable);
  expect(await stopPoll(id, {}, { via: held.via })).toMatchObject({ disposition: "running" });
  await sleep(1_500);
  expect(box.taken).toEqual([0]);
  expect(await polls(db)).toEqual([{ id, disposition: null, isToStop: true }]);
  await held.server.close();

  // So that it cannot be let go at first, which keeps nothing else waiting.
  await db.query("ALTER TABLE quasit_poll_attempt RENAME COLUMN stop_requested TO renamed");
  const { via } = await openedServer(url);
  await sleep(500);
  expect(await refusalOf(polled(via, automationId))).toEqual(unavailable);
  await db.query("ALTER TABLE quasit_poll_attempt RENAME COLUMN renamed TO stop_requested");
  await untilHandled(via, [{ nth: 1 }]);
  expect((await polls(db)).slice(0, 2)).toMatchObject([{ disposition: "interrupted" }, { disposition: "admitted" }]);
});

withPostgres("the polls of a server that waits for them no longer", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("do nothing in a transaction whose turn comes after that", async () => {
    const installation = await polledInstallation(url(), opening, { does: { reads: true } });
    const { host, stored } = installation;
    const read = Promise.withResolvers<undefined>();
    const turn = Promise.withResolvers<undefined>();
    const asked = vi.fn();
    Object.assign(host.keyValues, { get: () => (asked(), read.promise) });
    const waiting = vi.fn();
    const transact: typeof host.transact = async work => {
      if (asked.mock.calls.length > 0) {
        waiting();
        await turn.promise;
      }
      return host.transact(work);
    };
    const lost = Promise.withResolvers<undefined>();
    const polls = keepPolling({ ...host, transact }, lost.promise);
    await expect.poll(() => asked.mock.calls.length, patience).toBe(1);
    read.resolve(undefined);
    await expect.poll(() => waiting.mock.calls.length, patience).toBe(1);
    lost.resolve(undefined);
    turn.resolve(undefined);
    await polls.close();
    expect(await stored()).toEqual([{ disposition: null, reason: null, started: false }]);
  });

  it("are told as not stopped while a tool of a source goes on, so that the lock is kept", async () => {
    const { host } = await polledInstallation(url(), opening, { does: { reads: true } });
    const asked = vi.fn(() => new Promise<never>(() => undefined));
    Object.assign(host.keyValues, { get: asked });
    const polls = keepPolling(host, new Promise(() => undefined));
    await expect.poll(() => asked.mock.calls.length, patience).toBe(1);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const closed = expect(polls.close()).rejects.toThrow("The polls did not end in time");
    await vi.advanceTimersByTimeAsync(10_000);
    await closed;
  });
});
