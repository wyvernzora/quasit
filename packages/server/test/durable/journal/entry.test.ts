import { expect, onTestFinished } from "vitest";

import type { JsonObject } from "@quasit/core";

import { asAdmin } from "../../support/store/admin.ts";
import { runsTime } from "../../support/durable/clock.ts";
import { forge, savedBody } from "../../support/durable/forged.ts";
import { taskOf } from "../../support/durable/graph.ts";
import { outline, statusOf } from "../../support/durable/hosted.ts";
import { interruptions, storedRun, storedSteps } from "../../support/durable/recorded.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { type Given, outputOfRun, type Server, settled, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { events, type Handler } from "../../support/durable/world.ts";

const patience = { timeout: 10_000 };

const server = (): Server => ({
  connections: scripted({}).connections,
  tools: [],
  policy: () => true,
  checkOwner: () => Promise.resolve(),
});

/** Where a run whose first call is of a task saves that task's entry. */
const ofChild = (id: string) => ({ id, step: 4, head: { kind: "enter", path: "0/0" } }) as const;

/** Ends only once its run stops. */
const stopped = (signal: AbortSignal) =>
  new Promise<JsonObject>((_, reject) => {
    const stop = () => {
      reject(new Error("stopped"));
    };
    if (signal.aborted) {
      stop();
    }
    signal.addEventListener("abort", stop);
  });

/** The tasks whose drivers were opened, and so disposed of, since then. */
const startedSince = (count: number) => events.slice(count).filter(event => event.startsWith("disposed "));

const remove = (database: string, id: string, steps: number[]) =>
  asAdmin("DELETE FROM dbos.operation_outputs WHERE workflow_uuid = $1 AND function_id = ANY($2)", database, [
    id,
    steps,
  ]);

durableTest("a run records an entry of each task that starts, and of no other", async ({ durable }) => {
  const names = ["child", "large", "answered", "late", "idle"];
  const limits: Record<string, object> = { large: { maxBytes: 5 }, late: { timeoutMs: 0 } };
  const root: Handler = async ({ call }) => {
    await call("child", {});
    await settled(call("large", { text: "too long" }));
    await call("answered", {});
    await settled(call("late", {}));
    void call("idle", {});
    return {};
  };
  const tasks = names.map(name => taskOf(name, [], { ...(limits[name] && { limits: limits[name] }) }));
  const test = { answers: { answered: [{ output: {} }] } };
  const before = events.length;
  const given = { test, handlers: { root } };
  const id = await startSourced(durable, server(), [taskOf("root", names), ...tasks], given);
  expect(await outputOfRun(durable, id)).toEqual({});
  expect(await outline(durable.database, id)).toEqual([
    ...["0 4", "1 4:4:0:open", "2 4:4:0:enter"],
    ...["3 4:4:0/0:open", "4 4:4:0/0:enter", "5 4:4:0/0:close"],
    ...["6 4:4:0/1:open", "7 4:4:0/1:close"],
    ...["8 4:4:0/2:call", "9 4:4:0/2:result"],
    ...["10 4:4:0/3:open", "11 4:4:0/3:close"],
    ...["12 4:4:0/4:open", "13 4:4:0/4:close", "14 4:4:0:close"],
  ]);
  expect(startedSince(before)).toEqual(["disposed child", "disposed root"]);
});

durableTest.for<[string, Given, number]>([
  ["the run's limit", { limits: { timeoutMs: 300_000 } }, 300_000],
  ["the root's own limit", {}, 200_000],
  ["what the run was started with", {}, 600_000],
])("a run's tasks may run for %s from when it was first taken up", async ([what, given, ms], { durable }) => {
  onTestFinished(runsTime.reset);
  const root: Handler = ({ call }) => {
    // Which moves no time that this attempt records.
    runsTime.setWall(-3_600_000);
    return call("child", {});
  };
  const own = what === "the root's own limit" && { limits: { timeoutMs: ms } };
  const tasks = [taskOf("root", ["child"], { ...own }), taskOf("child")];
  const id = await startSourced(durable, server(), tasks, { ...given, handlers: { root } });
  await outputOfRun(durable, id);
  const claimedAt = Number((await storedRun(durable.database, id))?.workflow_deadline_epoch_ms) - 600_000;
  const ofRoot = await savedBody({ id, step: 2, head: { kind: "enter", path: "0" } });
  const ofItsChild = await savedBody(ofChild(id));
  expect([ofRoot.deadlineAt, ofItsChild.deadlineAt]).toEqual([claimedAt + ms, claimedAt + ms]);
  expect(ofRoot.at).toBeGreaterThanOrEqual(claimedAt);
  expect(ofItsChild.at).toBeGreaterThanOrEqual(ofRoot.at);
});

/** A run that closed after its child had ended: its root is held, and is again after a launch. */
async function closedAfterChild(durable: DurableWorker) {
  const root: Handler = async ({ call, signal }) => {
    await settled(call("child", {}));
    return stopped(signal);
  };
  const id = await startSourced(durable, server(), [taskOf("root", ["child"]), taskOf("child")], {
    handlers: { root },
  });
  await expect.poll(() => storedSteps(durable.database, id), patience).toHaveLength(6);
  await durable.runs().close(0);
  return id;
}

/** Move the recorded end of the child. */
const moveEnd = (ms: number) => async (database: string, id: string) => {
  const body = await savedBody(ofChild(id));
  return forge(database, ofChild(id), { ...body, deadlineAt: body.deadlineAt + ms });
};

const renamed = `UPDATE dbos.operation_outputs AS entry SET function_name = '4:4:0/0:enter:' || split_part(root.function_name, ':', 5)
  FROM dbos.operation_outputs AS root WHERE entry.workflow_uuid = $1 AND entry.function_id = 4
    AND root.workflow_uuid = $1 AND root.function_id = 2`;

const missing = (path: string) => `The journal holds steps of a task without its entry: enter of ${path}`;
const impossible = "What a saved entry says of a task's time is not what bounds it: enter of 0/0";

durableTest.for([
  {
    what: "a child's entry is missing",
    change: (database: string, id: string) => remove(database, id, [4]),
    reason: missing("0/0"),
    started: ["disposed root"],
  },
  {
    what: "the root's entry is missing",
    change: (database: string, id: string) => remove(database, id, [2]),
    reason: missing("0"),
    started: [],
  },
  { what: "a child's end is later", change: moveEnd(1), reason: impossible, started: ["disposed root"] },
  { what: "a child's end is earlier", change: moveEnd(-1), reason: impossible, started: ["disposed root"] },
  {
    what: "a child's entry has another name",
    change: (database: string, id: string) => asAdmin(renamed, database, [id]),
    reason: "The evaluation differs from its journal at position 3: enter of 0/0",
    started: ["disposed root"],
  },
])("a run in which $what ends before that task starts", async ({ change, reason, started }, { durable }) => {
  const { database } = durable;
  const id = await closedAfterChild(durable);
  await durable.launch();
  expect(await change(database, id)).toMatchObject({ rowCount: 1 });
  const saved = await storedSteps(database, id);
  const before = events.length;
  const log = await logged(async () => {
    durable.runs().ready();
    await expect.poll(() => statusOf(database, id), patience).toBe("ERROR");
  });
  expect(startedSince(before)).toEqual(started);
  expect(log).toContain(JSON.stringify(reason));
  await expect(durable.runs().result(id)).rejects.toThrow("internal");
  expect(await storedSteps(database, id)).toEqual(saved);
  expect(await interruptions(database, id)).toEqual([]);
});

/**
 * A run that closed while its first task ran, of three that it called at once. Of what it saved after its own entry,
 * only the open of the last is left, as if that had been stored before the two others were.
 */
async function closedWithLastOpen(durable: DurableWorker) {
  const names = ["child", "other", "last"];
  const seen = { called: names, isHeld: true };
  const root: Handler = async ({ call }) => {
    await Promise.all(seen.called.map(name => call(name, {})));
    return {};
  };
  const child: Handler = ({ signal }) => (seen.isHeld ? stopped(signal) : Promise.resolve({}));
  const tasks = [taskOf("root", names), ...names.map(name => taskOf(name))];
  const id = await startSourced(durable, server(), tasks, { handlers: { root, child } });
  await expect.poll(() => storedSteps(durable.database, id), patience).toHaveLength(7);
  await durable.runs().close(0);
  expect(await remove(durable.database, id, [3, 4, 6])).toMatchObject({ rowCount: 3 });
  seen.isHeld = false;
  return { id, seen };
}

durableTest("no task starts while a call that was saved after its own is not made again", async ({ durable }) => {
  const { id, seen } = await closedWithLastOpen(durable);
  const saved = await storedSteps(durable.database, id);
  seen.called = ["child"];
  const before = events.length;
  const log = await logged(async () => {
    await durable.launch();
    durable.runs().ready();
    await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
  });
  expect(startedSince(before)).toEqual(["disposed root"]);
  expect(log).toContain("The evaluation cannot reach all that its journal holds");
  expect(await storedSteps(durable.database, id)).toEqual(saved);
});

durableTest("a run whose calls were saved out of order goes on once it made them all again", async ({ durable }) => {
  const { id } = await closedWithLastOpen(durable);
  const before = events.length;
  await durable.launch();
  durable.runs().ready();
  expect(await outputOfRun(durable, id)).toEqual({});
  expect(startedSince(before)).toEqual(["disposed child", "disposed other", "disposed last", "disposed root"]);
  expect(await outline(durable.database, id)).toEqual([
    ...["0 4", "1 4:4:0:open", "2 4:4:0:enter", "3 4:4:0/0:open", "4 4:4:0/1:open", "5 4:4:0/2:open"],
    ...["6 4:4:0/0:enter", "7 4:4:0/0:close", "8 4:4:0/1:enter", "9 4:4:0/1:close"],
    ...["10 4:4:0/2:enter", "11 4:4:0/2:close", "12 4:4:0:close"],
  ]);
});
