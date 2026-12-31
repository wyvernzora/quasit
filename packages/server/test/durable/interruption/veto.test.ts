import { expect, onTestFinished, vi } from "vitest";

import { codes, type HostTool, QuasitError, type TaskDriver } from "@quasit/core";

import { asAdmin } from "../../support/store/admin.ts";
import { runsTime } from "../../support/durable/clock.ts";
import { marking } from "../../support/durable/evaluated.ts";
import { toolOf } from "../../support/durable/graph.ts";
import { admitted, hostedDatabase, outline, patience, scriptOf, statusOf } from "../../support/durable/hosted.ts";
import { interruptions, storedSteps } from "../../support/durable/recorded.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import { columnsHolding, logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { driverOf, events, type Handler } from "../../support/durable/world.ts";
import { repository } from "../../support/ref-workspace.js";

const tools = { first: "desk/first", second: "desk/second", third: "desk/third" };
const files = scriptOf("jobs/root", "return {};", tools);
const input = { note: "sentinel" };

/** Ends only when it is stopped. */
const endless = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => {
      reject(new Error("sentinel"));
    });
  });

/** Its first call is never answered. */
const inFirst: Handler = ({ call }) => call("first", input);
const waitingFirst: HostTool["execute"] = (_, signal) => endless(signal);

/** Its calls are made at once and all answered, after which it does not end. */
const afterThree: Handler = async ({ call, signal }) => {
  await Promise.all(Object.keys(tools).map(alias => call(alias, input)));
  return endless(signal);
};

/** A run on this process's own worker, with all that its host asked for. */
async function started(durable: DurableWorker, root: Handler, first?: HostTool["execute"]) {
  const stored = await hostedDatabase();
  const desk = Object.values(tools).map(name => toolOf(name));
  const world = scripted({ desk: first ? [toolOf(tools.first, { execute: first }), ...desk.slice(1)] : desk });
  const { connections, requests, leases } = world;
  const run = await admitted(stored, await repository(files), { identity: connections.identity, input });
  const driver = driverOf({ "jobs/root": root });
  const open = vi.fn<TaskDriver["open"]>((...given) => driver.open(...given));
  const read = vi.fn((revisions: readonly string[]) => stored.revisions.read(revisions));
  onTestFinished(runsTime.reset);
  await startHere(durable, run, { revisions: { read }, connections, driver: { ...driver, open } });
  const asked = () => ({ read: read.mock.calls.length, opened: open.mock.calls.length, requests: [...requests] });
  const lose = () => {
    read.mockRejectedValue(new QuasitError(codes.unavailable, "sentinel"));
    world.answer("desk", () => Promise.reject(new Error("sentinel")));
  };
  return { id: run.id, asked, lose, leases };
}

/** A run that closed in its first call, whose stored tasks and whose source are gone since. */
async function closedInCall(durable: DurableWorker) {
  const run = await started(durable, inFirst, waitingFirst);
  await expect.poll(() => run.asked().requests.at(-1), patience).toMatch("desk/first");
  await durable.runs().close(0);
  run.lose();
  return run;
}

async function relaunch(durable: DurableWorker) {
  await durable.launch();
  durable.runs().ready();
}

async function endsInterrupted(durable: DurableWorker, id: string) {
  await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
}

const inCall = { reason: "unanswered_call", position: 3, path: "0/0", count: 1 };

durableTest(
  "a run with a call that has no result ends as interrupted, for which nothing is read",
  async ({ durable }) => {
    const { database } = durable;
    const { id, asked, leases } = await closedInCall(durable);
    const before = asked();
    const saved = await storedSteps(database, id);
    expect(await outline(database, id)).toEqual(["0 4", "1 4:4:0:open", "2 4:4:0:enter", "3 4:4:0/0:call"]);
    expect(await interruptions(database, id)).toEqual([]);
    const log = await logged(async () => {
      await relaunch(durable);
      await endsInterrupted(durable, id);
    });
    expect(asked()).toEqual(before);
    expect(leases).toEqual({ acquired: 2, released: 2 });
    expect(await interruptions(database, id)).toEqual([inCall]);
    expect(await storedSteps(database, id)).toEqual(saved);
    const where = { reason: "unanswered_call", position: 3, count: 1 };
    const line = { level: "warn", msg: "run interrupted", code: "run_interrupted", runId: id, ...where };
    expect(log.split(JSON.stringify(line))).toHaveLength(2);
    expect(log).not.toContain('"level":"error"');
    expect(log).not.toContain("sentinel");
    expect(await columnsHolding("sentinel", database)).toEqual([]);
  },
);

durableTest(
  "a run is interrupted at its first call without a result, whatever was answered after",
  async ({ durable }) => {
    const { database } = durable;
    const { id, asked } = await started(durable, afterThree);
    await expect.poll(() => storedSteps(database, id), patience).toHaveLength(9);
    await durable.runs().close(0);
    const results = "DELETE FROM dbos.operation_outputs WHERE workflow_uuid = $1 AND function_id IN (4, 6)";
    expect(await asAdmin(results, database, [id])).toMatchObject({ rowCount: 2 });
    const before = asked();
    await relaunch(durable);
    await endsInterrupted(durable, id);
    expect(asked()).toEqual(before);
    expect(await interruptions(database, id)).toEqual([{ ...inCall, count: 2 }]);
  },
);

durableTest("a run whose time is over is still interrupted by a call without a result", async ({ durable }) => {
  const { id, asked } = await closedInCall(durable);
  const before = asked();
  runsTime.block(600_000);
  await relaunch(durable);
  await endsInterrupted(durable, id);
  expect(asked()).toEqual(before);
  expect(await interruptions(durable.database, id)).toEqual([inCall]);
});

durableTest("a run whose mark is refused for good ends as internal, with a line of its own", async ({ durable }) => {
  const { database } = durable;
  const { id, asked } = await closedInCall(durable);
  const before = asked();
  const send = vi.spyOn(marking, "send");
  send.mockRejectedValue(Object.assign(new Error("sentinel"), { code: "42501" }));
  onTestFinished(() => {
    send.mockRestore();
  });
  const log = await logged(async () => {
    await relaunch(durable);
    await expect.poll(() => statusOf(database, id), patience).toBe("ERROR");
  });
  await expect(durable.runs().result(id)).rejects.toThrow("internal");
  expect(send).toHaveBeenCalledOnce();
  expect(asked()).toEqual(before);
  const failed = { code: "interruption_mark_failed", runId: id, reason: "unanswered_call", position: 3, count: 1 };
  expect(log).toContain(JSON.stringify({ level: "error", msg: "run not evaluated", ...failed }));
  expect(log.split('"level":')).toHaveLength(2);
  expect(log).not.toContain("sentinel");
  expect(await columnsHolding("sentinel", database)).toEqual([]);
});

/** The next mark loses its connection, before or after it is saved, and the run's time ends meanwhile. */
function loseMark(isSaved: boolean) {
  const { send } = marking;
  marking.send = async statement => {
    marking.send = send;
    if (isSaved) {
      await statement();
    }
    runsTime.block(600_000);
    throw Object.assign(new Error("sentinel"), { code: "ECONNRESET" });
  };
  onTestFinished(() => {
    marking.send = send;
  });
}

durableTest.for([
  ["could not be saved at first", false],
  ["was saved without an answer", true],
] as const)("a run whose mark %s ends as interrupted once it has it, with one", async ([, isSaved], { durable }) => {
  const { id, asked } = await closedInCall(durable);
  const before = asked();
  loseMark(isSaved);
  await relaunch(durable);
  await endsInterrupted(durable, id);
  expect(asked()).toEqual(before);
  expect(await interruptions(durable.database, id)).toEqual([inCall]);
});

durableTest(
  "a close after the mark leaves the run pending with it, and the next launch ends it",
  async ({ durable }) => {
    const { database } = durable;
    const { id } = await closedInCall(durable);
    const { send } = marking;
    const closed = Promise.withResolvers<undefined>();
    marking.send = async statement => {
      marking.send = send;
      const answer = await statement();
      durable
        .runs()
        .close(0)
        .then(() => {
          closed.resolve(undefined);
        }, closed.reject);
      return answer;
    };
    const thrown = events.length;
    await relaunch(durable);
    await closed.promise;
    expect(await statusOf(database, id)).toBe("PENDING");
    expect(await interruptions(database, id)).toEqual([inCall]);
    expect(events.slice(thrown)).toEqual([]);
    await relaunch(durable);
    await endsInterrupted(durable, id);
    expect(await interruptions(database, id)).toEqual([inCall]);
  },
);
