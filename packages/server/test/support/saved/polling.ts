import { randomUUID } from "node:crypto";

import { expect, onTestFinished, vi } from "vitest";

import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { inTransaction } from "../../../dist/durable/admission/transaction.js";
import type { PollHost } from "../../../dist/saved/polls/poll.js";
import { savedPolls } from "../../../dist/saved/polls/open.js";
import { decodeCursor } from "../../../dist/store/polls/encoded.js";
import { gateIds } from "../../../src/saved/activate/decide/gates.js";
import type { PollRequest } from "../../../src/store/polls/reserve.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { sendingTo } from "../durable/provider-client.js";
import { createTask } from "../durable/saves.js";

import { carryingOut, runningWorkspace, type RunningWorkspace } from "./run-host.js";
import { takingItems } from "./starting.js";

/** What the source of these tests does before it returns one item, in this order, and what it returns in place of that. */
export interface Does {
  readonly claims?: boolean;
  readonly reads?: boolean;
  readonly sends?: number;
  readonly asks?: boolean;
  readonly keeps?: boolean;
  readonly ends?: "throws" | "empty" | "amiss" | "unfit";
}

const source = `import type { Context } from "./types.js";
export default async ({ settings, cursor = 0 }: any, { tools }: Context) => {
  const { claims, reads, sends = 0, asks, keeps, ends } = settings;
  const claimed = claims ? (await tools.claim({ entries: [{ key: "work" }], ttlSeconds: 600 })).claimed : [];
  await (reads && tools.read({ key: "k" }));
  for (let sent = 0; sent < sends; sent += 1) {
    await tools.send({ sent }).catch(() => undefined);
  }
  await (asks && tools.clerk({}));
  await (keeps && tools.keep({ key: "k", value: 1 }).catch(() => undefined));
  if (ends === "throws") {
    throw new Error("sentinel of the source");
  }
  const next = { cursor: cursor + 1 };
  const items = ends === "empty" ? [] : ends === "unfit" ? [1] : [{ after: cursor, claimed }];
  return ends === "amiss" ? next : { ...next, items };
};
`;
/** Gives back what the poll claimed, after it has tried to claim it itself. */
const target = `import type { Context } from "./types.js";
export default async ({ items }: any, { tools }: Context) => {
  const { claimed } = items[0];
  const again = await tools.claim({ entries: claimed.map((key: string) => ({ key })), ttlSeconds: 600 });
  await tools.release({ keys: claimed });
  return { items, again: again.claimed };
};
`;
const inNotes = { with: { namespace: "notes" } };
const tools = [
  { alias: "claim", select: "lease/claim" },
  { alias: "read", select: "kv/get", ...inNotes },
  { alias: "send", select: "mail/send" },
  { alias: "clerk", select: "clerk" },
  { alias: "keep", select: "kv/set", ...inNotes },
];
const outputSchemaText = '{"type":"object","properties":{"items":{"type":"array"}}}';
export const shortMs = 4_000;
const tasks = [
  { ...createTask("watch", source, tools), outputSchemaText },
  { ...createTask("hasty", source, tools), outputSchemaText, limitsText: JSON.stringify({ timeoutMs: shortMs }) },
  {
    ...createTask("handle", target, [
      { alias: "claim", select: "lease/claim" },
      { alias: "release", select: "lease/release" },
      { alias: "send", select: "mail/send" },
    ]),
    ...takingItems,
  },
];

/** The polls of this process, beside the runs that they start. */
async function opened(workspace: RunningWorkspace, modelUrl: string) {
  const { requesting, pool, stores, database } = workspace;
  const provider = { url: modelUrl };
  const { host: runHost, output } = await carryingOut(workspace, {}, { provider });
  const driver = createTypeScriptDriver({ timeoutMs: 120_000 });
  const sender = sendingTo(modelUrl);
  const installed = runHost.connections.gates;
  const unheld = () => ({ release: () => undefined });
  const log: unknown[] = [];
  const present = { database: Promise.resolve(database), isInstalling: false };
  const db = { query: pool.query.bind(pool) as Queryable["query"] };
  const host: Omit<PollHost, "loading"> = {
    ...{ ...requesting, ...runHost, driver, sender, db, reads: pool, keyValues: { ...workspace.keyValues } },
    log: entry => log.push(entry),
    over: new AbortController().signal,
    gates: {
      prepare: gates => (present.isInstalling ? undefined : installed.prepare(gates, unheld)),
      isAbsent: installed.isAbsent,
    },
    transact: async work => inTransaction(await present.database, work),
  };
  const polls = savedPolls(host);
  onTestFinished(async () => {
    await polls.close();
    await Promise.all([driver.close(), sender.close(), stores.close()]);
  });
  /** Have a query by which a source is read, or looks for its reservation, be made by this. */
  const querying = (instead: (query: () => ReturnType<Queryable["query"]>, text: string) => Promise<unknown>) => {
    const { query } = db;
    Object.assign(db, {
      query: (text: string, values?: unknown[]) => instead(() => query(text, values), text),
    });
  };
  return { host, log, output, polls, present, querying };
}

/**
 * An installation whose automation polls a source that does this, and hands its items to a task that gives them back.
 */
export async function polledInstallation(
  url: string,
  opening: Parameters<typeof runningWorkspace>[1],
  {
    does = {},
    task = "watch",
    modelUrl = "http://127.0.0.1:9",
    everyMs = 60_000,
  }: { does?: Does; task?: string; modelUrl?: string; everyMs?: number } = {},
) {
  const workspace = await runningWorkspace(url, opening, tasks);
  const { pool, setAutomation, taskOf, automationId } = workspace;
  const settingsOf = (settings: Does, interval = everyMs) => ({
    taskId: taskOf("handle"),
    producer: { kind: "poll", taskId: taskOf(task), everyMs: interval, settings },
  });
  await setAutomation(settingsOf(does));
  const carrying = await opened(workspace, modelUrl);
  const rows = async (sql: string, values: unknown[] = []) =>
    (await pool.query(sql, values)).rows as Record<string, unknown>[];

  async function asked(of = automationId): Promise<PollRequest> {
    const [guard] = await rows(
      "SELECT action_generation AS action, timer_generation AS timer FROM quasit_workflow_guard WHERE workflow_id = $1",
      [of],
    );
    const origin = { kind: "timer", timerGeneration: BigInt(guard?.timer as string) } as const;
    return { decisionId: randomUUID(), automationId: of, actionGeneration: BigInt(guard?.action as string), origin };
  }

  /** So many more automations on the same source. Answers their IDs. */
  const others = (count: number) => {
    const made = { op: "setAutomation", enabled: true, input: {}, overlap: false, ...settingsOf(does) };
    return workspace.installing(...Array.from({ length: count }, () => ({ ...made, name: `other ${randomUUID()}` })));
  };

  const isFree = async () => (await rows("SELECT FROM quasit_workflow_occupancy WHERE end_at IS NULL")).length === 0;

  return {
    ...{ ...workspace, ...carrying, asked },
    /** Have the source do this from now on, and change how often it is polled or something else of its automation. */
    change: (settings: Does, { interval = everyMs, ...given }: { interval?: number; [other: string]: unknown } = {}) =>
      setAutomation({ ...settingsOf(settings, interval), ...given }),
    operate: workspace.change,
    others,
    /** Another automation on the same source. Answers its ID. */
    other: async () => {
      const [otherId = ""] = await others(1);
      return otherId;
    },
    untilInstalled: () =>
      vi.waitFor(() => {
        const connection = gateIds.connection(workspace.mailId);
        expect(carrying.host.gates.prepare([connection, gateIds.automation(automationId)])).toBeDefined();
      }, 20_000),
    /** Poll once, and answer what came of it once nothing of it goes on any more. */
    polled: async (request?: PollRequest) => {
      const { answer, settled } = carrying.polls.poll(request ?? (await asked()));
      await settled;
      return answer;
    },
    stored: () =>
      rows(`SELECT disposition, reason, run_id IS NOT NULL AS started FROM quasit_poll_attempt ORDER BY reserved_at`),
    /** When each poll was reserved, by the clock of the database. */
    reservedAt: async () =>
      (await rows("SELECT reserved_at AS at FROM quasit_poll_attempt ORDER BY at")).map(({ at }) => at as number),
    cursor: async () => {
      const [saved] = await rows("SELECT cursor FROM quasit_cursor");
      return saved?.cursor ? decodeCursor(saved.cursor as Buffer) : undefined;
    },
    isFree,
    untilFree: () => expect.poll(isFree, { timeout: 20_000, interval: 20 }).toBe(true),
  };
}

export type PolledInstallation = Awaited<ReturnType<typeof polledInstallation>>;

/** The run that a poll has started, which it has to have. */
export function runIdOf(answer: Awaited<ReturnType<PolledInstallation["polled"]>>) {
  expect(answer).toMatchObject({ state: "decided", poll: { disposition: "admitted" } });
  return (answer.state === "decided" ? answer.poll.runId : undefined) ?? "";
}
