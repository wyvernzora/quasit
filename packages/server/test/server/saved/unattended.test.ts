import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { Client } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";

import type { Sender } from "@quasit/api";
import {
  cancelSavedRun,
  listPendingNotices,
  type ListSavedRunsParams,
  listSavedRuns,
  readRunSource,
  readSavedRun,
  readSavedRunStats,
  readSpentTokens,
} from "@quasit/api/internal";

import { conversationRule } from "../../../dist/server/saved/services.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { createTask } from "../../support/durable/saves.js";
import { sessions } from "../../support/durable/sessions.js";
import { refusalOf, there } from "../../support/saved/api.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { changed, published, saved, started } from "../../support/saved/commands.js";
import { mailServer } from "../../support/saved/run-host.js";
import { takingItems } from "../../support/saved/starting.js";
import {
  asOfEarlierRelease,
  claimedByAnother,
  claimedFor,
  endOf,
  openedServer,
  ownDatabase,
  placesOfRuns,
  quietInference,
} from "../../support/server/saved.js";

vi.setConfig({ testTimeout: 120_000 });

/** Sends its input, and fails after that if it is to. */
const letter = `import type { Context } from "./types.js";
export default async (input: any, { tools }: Context): Promise<any> => {
  await tools.send(input);
  if (input.fails) {
    throw new Error("Not today");
  }
  return input;
};
`;
const sending = createTask("letter", letter, [{ alias: "send", select: "mail/send" }]);
const notify = createTask("notify", "export default (notice: any) => ({ told: notice.runId });\n");
/** Takes no notice of a run. */
const picky = {
  ...createTask("picky", "export default () => ({});\n"),
  inputSchemaText: '{"type":"object","properties":{"event":{"type":"string","enum":["automation broken"]}}}',
};
const timed = { ...createTask("timed", "export default () => ({ done: true });\n"), ...takingItems };

const mailAt = (address: string) => ({
  ...{ op: "setConnection", name: "mail", driver: "mcp", address, auth: null, tools: "all" },
});
const everyMinute = (taskId: string) => ({
  ...{ op: "setAutomation", name: "minutely", enabled: true, taskId },
  producer: { kind: "schedule", cron: "* * * * *" },
});
const withServer = (failureTaskId: string | null, captureConversation: boolean) => ({
  ...{ op: "setServer", limits: {}, captureConversation, maxSessions: null, failureTaskId },
});
/** So that the minute that has begun, or else the next one, is due whenever the schedule was set. */
const setLongAgo = (db: Queryable) => db.query("UPDATE quasit_workflow_guard SET effective_at = 0");

/** What is waited for because another session has locked it. */
const waiting = `SELECT DISTINCT substring(query FROM
    'quasit_validation|quasit_schedule_decision|quasit_failure_event|dbos.workflow_status') AS place
  FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;

/** The runs that match, once there are so many and all have ended. */
const ended = (via: Sender, query: ListSavedRunsParams, count: number, timeout = 20_000) =>
  vi.waitFor(
    async () => {
      const { runs } = await listSavedRuns(query, { via });
      expect(runs).toHaveLength(count);
      expect(runs.filter(({ completedAt }) => completedAt === undefined)).toEqual([]);
      return runs;
    },
    { timeout, interval: 100 },
  );

/** The runs of which the failure task was told, in the order of their IDs. */
async function toldOf(via: Sender, count: number) {
  const runs = await ended(via, { origin: "failure" }, count);
  const told = await Promise.all(runs.map(async ({ runId }) => (await readSavedRun(runId, { via })).tree));
  return told.map(({ calls }) => (calls[0]?.output as { told: string }).told).toSorted();
}

it("starts what is due, tells of each failure once and shows the runs, also once it is opened again", async () => {
  const { url, db } = await ownDatabase();
  const mail = await mailServer();
  const first = await openedServer(url);
  await changed(first.via, [mailAt(mail.url)]);
  await mail.listed;
  const { tasks } = await saved(first.via, [timed, sending, notify, picky]);
  await published(first.via);
  const idOf = (name: string) => there(tasks.find(({ taskId }) => taskId === taskIdOf(name))).taskId;
  await changed(first.via, [everyMinute(idOf("timed")), withServer(idOf("notify"), true)]);
  const fail = (via: Sender) => started(via, { kind: "task", taskId: idOf("letter"), input: { fails: true } });

  const failed = await fail(first.via);
  expect(await toldOf(first.via, 1)).toEqual([failed]);

  await setLongAgo(db);
  const [scheduled] = await ended(first.via, { task: "timed" }, 1, 65_000);
  const { runId } = there(scheduled);
  expect(scheduled).toMatchObject({ origin: "trigger", status: "succeeded", automation: { name: "minutely" } });
  expect(await readSavedRun(runId, { via: first.via })).toMatchObject({
    ...{ run: { runId }, incomplete: [], selection: { state: "proven", rootTaskId: idOf("timed") } },
    tree: { calls: [{ output: { done: true } }] },
  });
  expect(await readRunSource(runId, idOf("timed"), { via: first.via })).toMatchObject({ source: timed.source });
  // One that is to go is told of as one that never was.
  await db.query("UPDATE quasit_run_admission SET deletion_planned_at = 1 WHERE run_id = $1", [runId]);
  expect(await refusalOf(readSavedRun(runId, { via: first.via }))).toEqual(
    await refusalOf(readSavedRun(randomUUID(), { via: first.via })),
  );

  const arrived = Promise.withResolvers<undefined>();
  const letGo = Promise.withResolvers<undefined>();
  mail.meanwhile(() => {
    arrived.resolve(undefined);
    return letGo.promise;
  });
  const missed = await fail(first.via);
  await arrived.promise;
  const closing = first.server.close();
  letGo.resolve(undefined);
  expect(await closing).toEqual({ status: "stopped" });
  expect((await db.query("SELECT FROM quasit_notice")).rowCount).toBe(1);

  const { via, told } = await openedServer(url);
  await told({ msg: "failure decided", runId: missed, disposition: "admitted" });
  await told({ msg: "old runs deleted", count: 1 });
  expect(await toldOf(via, 2)).toEqual([failed, missed].toSorted());
  expect((await readSavedRunStats({ task: "letter" }, { via })).byStatus).toMatchObject({ failed: 2 });
  expect((await readSpentTokens({ via })).hours).toEqual([]);

  await changed(via, [withServer(idOf("picky"), true)]);
  const untold = await fail(via);
  await vi.waitFor(async () => {
    const [notice] = (await listPendingNotices({}, { via })).notices;
    expect(notice).toMatchObject({ subject: untold, blockers: ["notice_mismatch"] });
  }, 20_000);

  await changed(via, [withServer(idOf("notify"), false)]);
  mail.meanwhile(() => new Promise(() => undefined));
  const stopped = await fail(via);
  const rule = conversationRule(db);
  expect(await Promise.all([rule.atAdmission(missed), rule.atAdmission(stopped), rule.now()])).toEqual([
    true,
    false,
    false,
  ]);
  expect(await cancelSavedRun(stopped, {}, { via })).toMatchObject({ state: "recorded" });
  await vi.waitFor(async () => {
    expect((await readSavedRun(stopped, { via })).run.status).toBe("cancelled");
  }, 20_000);
  // Whether its conversation may be told now cannot be found out any more.
  await db.query(`UPDATE quasit_settings_version AS saved SET policy = 'damaged' FROM quasit_activation AS live
    JOIN quasit_workspace AS head ON head.live_activation = live.id WHERE saved.id = live.settings_id`);
  expect(await refusalOf(readSavedRun(failed, { via }))).toEqual({ status: 503, code: "unavailable" });
});

it("leaves a run that waits at the close to the next server, whatever else holds the close up", async () => {
  const { url, db } = await ownDatabase();
  const mail = await mailServer();
  const first = await openedServer(url, { graceMs: 8_000 });
  await changed(first.via, [mailAt(mail.url)]);
  await mail.listed;
  const { tasks } = await saved(first.via, [sending]);
  await published(first.via);
  const { taskId } = there(tasks[0]);
  const letGo = Promise.withResolvers<undefined>();
  mail.present.onSend = () => letGo.promise;
  await Promise.all(
    Array.from({ length: placesOfRuns }, () => started(first.via, { kind: "task", taskId, input: {} })),
  );
  await vi.waitFor(() => {
    expect(mail.calls).toHaveLength(placesOfRuns);
  }, 20_000);

  const holder = new Client({ connectionString: url });
  onTestFinished(() => holder.end());
  await holder.connect();
  await holder.query("BEGIN");
  await holder.query("LOCK TABLE quasit_failure_event IN ACCESS EXCLUSIVE MODE");
  await changed(first.via, [withServer(null, true)]);
  await vi.waitFor(async () => {
    expect((await db.query(waiting)).rows).toEqual([{ place: "quasit_failure_event" }]);
  }, 10_000);
  const waits = await started(first.via, { kind: "task", taskId, input: { nth: "last" } });
  const closing = first.server.close();
  // Each of the others gives its place back.
  letGo.resolve(undefined);
  expect(await closing).toEqual({ status: "stopped" });
  await holder.query("ROLLBACK");
  const { rows } = await db.query("SELECT status FROM dbos.workflow_status WHERE workflow_uuid = $1", [waits]);
  expect(rows).toEqual([{ status: "ENQUEUED" }]);

  await openedServer(url);
  expect(await endOf(url, waits)).toMatchObject({ status: "SUCCESS" });
  expect(mail.calls).toHaveLength(placesOfRuns + 1);
});

it("has live tasks checked again that it prepares otherwise before a schedule starts them", async () => {
  const { url, db } = await ownDatabase();
  const first = await openedServer(url);
  const { tasks } = await saved(first.via, [timed]);
  await published(first.via);
  await changed(first.via, [everyMinute(there(tasks[0]).taskId)]);
  await first.server.close();
  await claimedByAnother(db);
  await asOfEarlierRelease(db);
  await setLongAgo(db);
  // A slot is due for half a minute, and is to be so at once.
  await vi.waitFor(
    () => {
      expect(new Date().getSeconds()).toBeLessThan(15);
    },
    { timeout: 50_000, interval: 200 },
  );

  // So that the first try finds them busy.
  const inference = async () => {
    await claimedFor(db, 3_000);
    return quietInference();
  };
  const { via, log, told } = await openedServer(url, { inference });
  await told({ level: "info", msg: "live tasks checked again" });
  expect(await ended(via, { task: "timed" }, 1)).toMatchObject([{ origin: "trigger", status: "succeeded" }]);
  expect(log).not.toContainEqual(expect.objectContaining({ msg: "run refused" }));
});

it("only collects while the runs are held", async () => {
  const { url, db } = await ownDatabase();
  const first = await openedServer(url);
  const { tasks } = await saved(first.via, [timed]);
  await published(first.via);
  const taskId = there(tasks[0]).taskId;
  await started(first.via, { kind: "task", taskId, input: {} });
  await ended(first.via, { task: "timed" }, 1);
  await saved(first.via, [notify]);
  await saved(first.via, [createTask("other")]);
  await changed(first.via, [everyMinute(taskId)]);
  await first.server.close();
  await setLongAgo(db);
  // As one that ended, of which nobody was told, and that is to go.
  await db.query("UPDATE quasit_run_admission SET ended_seen_at = NULL, deletion_planned_at = 1");
  const stored = async () => [
    (await db.query("SELECT * FROM quasit_run_admission ORDER BY run_id")).rows,
    (await db.query("SELECT * FROM quasit_schedule_decision")).rows,
  ];
  const before = await stored();

  const { told } = await openedServer(url, { hold: true });
  await told({ msg: "saved records collected", receipts: 0 });
  // Each of the others looks as soon as it is opened, and again after a second, ten seconds or an hour.
  await sleep(1_500);
  expect(await stored()).toEqual(before);
});

const holding = "LOCK TABLE quasit_review, quasit_schedule_decision, quasit_failure_event IN ACCESS EXCLUSIVE MODE";

it("closes within its grace whatever it does by itself, and leaves no session", async () => {
  const { url, db, database } = await ownDatabase();
  const first = await openedServer(url);
  const { tasks } = await saved(first.via, [timed]);
  await published(first.via);
  await changed(first.via, [everyMinute(there(tasks[0]).taskId)]);
  await first.server.close();
  await setLongAgo(db);

  const holder = new Client({ connectionString: url });
  onTestFinished(() => holder.end());
  await holder.connect();
  // After the tables were created and before anything begins by itself.
  const inference = async () => {
    await holder.query("BEGIN");
    await holder.query(holding);
    return quietInference();
  };
  const { server } = await openedServer(url, { inference });
  await vi.waitFor(
    async () => {
      expect((await db.query(waiting)).rows).toHaveLength(4);
    },
    { timeout: 65_000, interval: 20 },
  );
  const closesAt = performance.now();
  expect(await server.close()).toEqual({ status: "stopped" });
  expect(performance.now() - closesAt).toBeLessThan(20_000);
  // That of the holder.
  expect(await sessions(database)).toBe(1);
});
