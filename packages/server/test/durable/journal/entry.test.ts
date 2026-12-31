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

/** A run that closed after its child had ended, while its root was held. */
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

const stoppedInRoot = { reason: "ambiguous_stop", position: 1, path: "0", count: 1 };

durableTest.for([
  { whose: "a child", step: 4, where: "5: task-close of 0/0" },
  { whose: "the root", step: 2, where: "3: task-open of 0/0" },
])("a run in which the entry of $whose is missing is refused, and starts no task", async (given, { durable }) => {
  const { step, where } = given;
  const { saved, log, id } = await changedAfterChild(durable, (database, run) => remove(database, run, [step]));
  expect(log).toContain('"code":"replay_mismatch"');
  expect(log).toContain(`The saved steps are not those of one run at position ${where}`);
  await expect(durable.runs().result(id)).rejects.toThrow("internal");
  expect(await storedSteps(durable.database, id)).toEqual(saved);
  expect(await interruptions(durable.database, id)).toEqual([]);
});

durableTest("a run in which a child's end is another is interrupted, and starts no task", async ({ durable }) => {
  const { saved, log, id } = await changedAfterChild(durable, moveEnd(1));
  expect(log).toContain('"msg":"run interrupted"');
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(await storedSteps(durable.database, id)).toEqual(saved);
  expect(await interruptions(durable.database, id)).toEqual([stoppedInRoot]);
});

durableTest("a run in which a child's entry has another name ends as unreadable", async ({ durable }) => {
  const change = (database: string, id: string) => asAdmin(renamed, database, [id]);
  const { saved, log, id } = await changedAfterChild(durable, change);
  expect(log).toContain('"code":"record_unreadable"');
  await expect(durable.runs().result(id)).rejects.toThrow("record_unreadable");
  expect(await storedSteps(durable.database, id)).toEqual(saved);
  expect(await interruptions(durable.database, id)).toEqual([]);
});

/** A run that closed after its child had ended, once an attempt after this change has ended it. No task starts. */
async function changedAfterChild(
  durable: DurableWorker,
  change: (database: string, id: string) => Promise<{ rowCount: number | null }>,
) {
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
  expect(startedSince(before)).toEqual([]);
  return { saved, log, id };
}

/**
 * A run that closed while its first task ran, of three that it called at once. Of what it saved after its own entry,
 * only the open of the last is left, as if that had been stored before the two others were.
 */
async function closedWithLastOpen(durable: DurableWorker) {
  const names = ["child", "other", "last"];
  const root: Handler = async ({ call }) => {
    await Promise.all(names.map(name => call(name, {})));
    return {};
  };
  const child: Handler = ({ signal }) => stopped(signal);
  const tasks = [taskOf("root", names), ...names.map(name => taskOf(name))];
  const id = await startSourced(durable, server(), tasks, { handlers: { root, child } });
  await expect.poll(() => storedSteps(durable.database, id), patience).toHaveLength(7);
  await durable.runs().close(0);
  expect(await remove(durable.database, id, [3, 4, 6])).toMatchObject({ rowCount: 3 });
  return id;
}

durableTest("a run whose calls were saved out of order is interrupted, and makes none again", async ({ durable }) => {
  const id = await closedWithLastOpen(durable);
  const saved = await storedSteps(durable.database, id);
  const before = events.length;
  await durable.launch();
  durable.runs().ready();
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(startedSince(before)).toEqual([]);
  expect(await storedSteps(durable.database, id)).toEqual(saved);
  expect(await interruptions(durable.database, id)).toEqual([{ ...stoppedInRoot, count: 2 }]);
});
