import { setTimeout as sleep } from "node:timers/promises";

import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { expect, onTestFinished, vi } from "vitest";

import { lockedRun } from "../../../dist/durable/cancellation/run-row.js";
import { requestCancellation } from "../../../dist/store/cancellation/store.js";
import { asAdmin } from "../../support/store/admin.ts";
import { asking, holdingDecisions } from "../../support/durable/asking.ts";
import { lockWaiters } from "../../support/durable/cancelling.ts";
import { marking, preparing } from "../../support/durable/evaluated.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { statusOf } from "../../support/durable/hosted.ts";
import { interruptions, storedSteps } from "../../support/durable/recorded.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { restart, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { events } from "../../support/durable/world.ts";

const patience = { timeout: 10_000 };
const mark = { reason: "unanswered_call", position: 3, path: "0/0", count: 1 };

/** A run that closed in its only call. */
async function closedInCall(durable: DurableWorker) {
  const execute = (_: unknown, signal: AbortSignal) =>
    new Promise<never>((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        reject(new Error("stopped"));
      });
    });
  const { connections } = scripted({ a: [toolOf("a/one", { execute })] });
  const server = { connections, tools: [], policy: () => true, checkOwner: () => Promise.resolve() };
  const id = await startSourced(durable, server, [taskOf("root", ["a/one"])]);
  await expect.poll(() => storedSteps(durable.database, id), patience).toHaveLength(4);
  await durable.runs().close(0);
  return id;
}

/** The names of the run's steps are read, and then kept from its next attempt until they are given. */
function holdSteps(id: string) {
  const database = DBOSExecutor.globalInstance?.systemDatabase;
  if (!database) {
    throw new Error("The library is not launched");
  }
  const read = database.getAllOperationResults.bind(database);
  const { promise: given, resolve } = Promise.withResolvers<undefined>();
  const isRead = vi.fn();
  const spy = vi.spyOn(database, "getAllOperationResults").mockImplementation(async (run, ...rest) => {
    const steps = await read(run, ...rest);
    if (run === id) {
      isRead();
      await given;
    }
    return steps;
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
  return {
    isRead,
    give: () => {
      resolve(undefined);
    },
  };
}

/** Count the statements that mark a run and the reads of this run's stored tasks. */
function watch(id: string) {
  const prepare = preparing.get(id);
  if (!prepare) {
    throw new Error("The run is not of this process");
  }
  const load = vi.fn();
  preparing.set(id, async sealed => {
    const run = await prepare(sealed);
    load.mockImplementation(run.load);
    return { ...run, load };
  });
  const mark = vi.spyOn(marking, "send");
  onTestFinished(() => {
    mark.mockRestore();
  });
  return () => ({ marks: mark.mock.calls.length, loads: load.mock.calls.length });
}

const takeOver = (database: string, id: string) =>
  asAdmin("UPDATE dbos.workflow_status SET owner_xid = 'another' WHERE workflow_uuid = $1", database, [id]);

const lost = (id: string) => `threw Error: Workflow ${id} is no longer owned by this execution`;

/** Somebody asks before the mark is tried, or as its first try loses its connection. */
const requests = [
  { when: "before it is marked", tries: 1 },
  { when: "between two tries of its mark", tries: 2 },
];

durableTest.for(requests)("a run that is asked to be cancelled $when has no mark", async ({ tries }, { durable }) => {
  const id = await closedInCall(durable);
  await durable.launch();
  const { ask, resolution } = asking(durable.database);
  const decisions = holdingDecisions();
  const askHeld = async () => {
    await ask(id);
    await expect.poll(decisions.come, patience).toBe(1);
  };
  const marks = vi.spyOn(marking, "send");
  onTestFinished(() => {
    marks.mockRestore();
  });
  if (tries === 1) {
    await askHeld();
  } else {
    marks.mockImplementationOnce(async () => {
      await askHeld();
      throw Object.assign(new Error("the connection was lost"), { code: "ECONNRESET" });
    });
  }
  durable.runs().ready();
  await expect.poll(() => marks.mock.calls, patience).toHaveLength(tries);
  // Longer than it takes to end a run that is marked.
  await sleep(500);
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  decisions.open();
  expect(await resolution(id)).toBe("confirmed");
  await expect(durable.runs().result(id)).rejects.toThrow("cancelled");
  expect(await interruptions(durable.database, id)).toEqual([]);
});

durableTest("a run is not marked if a request is committed while its mark waits for its row", async ({ durable }) => {
  const id = await closedInCall(durable);
  await durable.launch();
  const { pool, resolution } = asking(durable.database);
  const { send } = marking;
  onTestFinished(() => {
    marking.send = send;
  });
  marking.send = async statement => {
    marking.send = send;
    const other = await pool.connect();
    await other.query("BEGIN");
    await lockedRun(other, id);
    await requestCancellation(other, { runId: id, actor: "ada", ended: false });
    const sent = statement();
    await lockWaiters(durable.database, 1);
    await other.query("COMMIT");
    other.release();
    return sent;
  };
  durable.runs().ready();
  expect(await resolution(id)).toBe("confirmed");
  await expect(durable.runs().result(id)).rejects.toThrow("cancelled");
  expect(await interruptions(durable.database, id)).toEqual([]);
});

durableTest("a run that closes while its steps are read is not marked until the next launch", async ({ durable }) => {
  const id = await closedInCall(durable);
  await durable.launch();
  const steps = holdSteps(id);
  const asked = watch(id);
  const thrown = events.length;
  durable.runs().ready();
  await expect.poll(() => steps.isRead.mock.calls, patience).toHaveLength(1);
  const closed = durable.runs().close(1_000);
  steps.give();
  await closed;
  expect(asked()).toEqual({ marks: 0, loads: 0 });
  expect(await interruptions(durable.database, id)).toEqual([]);
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  expect(events.slice(thrown)).toEqual([]);
  await durable.launch();
  durable.runs().ready();
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(await interruptions(durable.database, id)).toEqual([mark]);
});

durableTest.for([
  {
    what: "taken over",
    change: ({ database }: DurableWorker, id: string) => takeOver(database, id),
    end: lost,
    status: "PENDING",
  },
  {
    what: "cancelled",
    change: (durable: DurableWorker, id: string) => durable.runs().cancel(id),
    end: (id: string) => `threw Error: Workflow ${id} has been cancelled`,
    status: "CANCELLED",
  },
])("a run that is $what while its steps are read is not marked", async ({ change, end, status }, { durable }) => {
  const id = await closedInCall(durable);
  await durable.launch();
  const steps = holdSteps(id);
  const asked = watch(id);
  const thrown = events.length;
  durable.runs().ready();
  await expect.poll(() => steps.isRead.mock.calls, patience).toHaveLength(1);
  await change(durable, id);
  steps.give();
  await expect.poll(() => events.slice(thrown), patience).toHaveLength(1);
  expect(asked()).toEqual({ marks: 0, loads: 0 });
  expect(await interruptions(durable.database, id)).toEqual([]);
  expect(events.slice(thrown)).toEqual([end(id)]);
  expect(await statusOf(durable.database, id)).toBe(status);
  await durable.runs().cancel(id);
  await restart(durable);
});

durableTest.for([
  { when: "before", kept: [] },
  { when: "after", kept: [mark] },
])("a run that is taken over right $when its mark is left to the other", async ({ when, kept }, { durable }) => {
  const id = await closedInCall(durable);
  const { send } = marking;
  marking.send = async statement => {
    marking.send = send;
    if (when === "before") {
      await takeOver(durable.database, id);
      return statement();
    }
    const answer = await statement();
    await takeOver(durable.database, id);
    return answer;
  };
  const thrown = events.length;
  const log = await logged(async () => {
    await durable.launch();
    durable.runs().ready();
    await expect.poll(() => events.slice(thrown), patience).toHaveLength(1);
  });
  expect(events.slice(thrown)).toEqual([lost(id)]);
  expect(log).not.toContain('"runId"');
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  expect(await interruptions(durable.database, id)).toEqual(kept);
  await durable.runs().cancel(id);
  await restart(durable);
});
