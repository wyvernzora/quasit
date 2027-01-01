import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { expect, onTestFinished, vi } from "vitest";

import { codes, type HostTool, QuasitError } from "@quasit/core";

import { runsTime } from "../../support/durable/clock.ts";
import { toolOf } from "../../support/durable/graph.ts";
import { admitted, type Hosted, hostedDatabase, outline, patience, scriptOf } from "../../support/durable/hosted.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { repository } from "../../support/ref-workspace.js";

const root = scriptOf("jobs/root", "return await tools.first({});", { first: "desk/first" });
const rootLimited = {
  ...root,
  "tasks/jobs/root/task.yaml": `${String(root["tasks/jobs/root/task.yaml"])}limits: { timeoutMs: 300000 }\n`,
};
const quickly = { soonMs: [1, 1], slowMs: 1 };

function libraryDatabase() {
  const database = DBOSExecutor.globalInstance?.systemDatabase;
  if (!database) {
    throw new Error("The library is not launched");
  }
  return database;
}

type Read = "listWorkflows" | "getAllOperationResults";

/** The library's next answer to this read of a run comes so much later, and is that its query took too long. */
function delayOnce(method: Read, ms: number) {
  const database = libraryDatabase();
  const answer = database[method].bind(database) as (...given: unknown[]) => Promise<never>;
  const reads: unknown[] = [];
  const spy = vi.spyOn(database, method).mockImplementation((...given: unknown[]) => {
    // The library lists runs too, as it takes them off the queue, and names no workflow.
    const isOurs = method !== "listWorkflows" || (given[0] as { workflowName?: string }).workflowName !== undefined;
    if (!isOurs || reads.push(given) > 1) {
      return answer(...given);
    }
    runsTime.block(ms);
    return Promise.reject(new LibraryError.DBOSQueryTimeoutError(ms));
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
  return reads;
}

/** The stored tasks, given at the second try and after so much time, in which the system clock is also set back. */
function slowRevisions({ revisions }: Hosted, ms: number) {
  let reads = 0;
  const read: typeof revisions.read = asked => {
    if (++reads > 1) {
      return revisions.read(asked);
    }
    runsTime.block(ms);
    runsTime.setWall(-600_000);
    const lost = new QuasitError(codes.unavailable, "lost", { cause: new Error("Connection terminated") });
    return Promise.reject(lost);
  };
  return { read };
}

/** Admit a run of 300 seconds that needs a source, and start it on this process's own worker. */
async function started(durable: DurableWorker, files: typeof root, readMs: number) {
  const stored = await hostedDatabase();
  const world = scripted({ desk: [toolOf("desk/first")] });
  const { connections } = world;
  const own = files === root ? { limits: { timeoutMs: 300_000 } } : {};
  const run = await admitted(stored, await repository(files), { identity: connections.identity, ...own });
  onTestFinished(runsTime.reset);
  const start = () => startHere(durable, run, { revisions: slowRevisions(stored, readMs), connections }, quickly);
  return { world, id: run.id, start };
}

durableTest.for([
  ["the host's limit", root],
  ["the root task's own", rootLimited],
] as const)("all that a run waited for before it asks its sources is taken off %s", async ([, files], { durable }) => {
  const { world, id, start } = await started(durable, files, 60_000);
  const late = Promise.withResolvers<HostTool[]>();
  let stopped: AbortSignal | undefined;
  world.answer("desk", signal => {
    stopped = signal;
    return late.promise;
  });
  const reads = [delayOnce("listWorkflows", 60_000), delayOnce("getAllOperationResults", 60_000)];
  // As if it had been taken off the queue so long before it could begin.
  runsTime.block(100_000);
  const log = await logged(async () => {
    await start();
    await expect.poll(() => stopped, patience).toBeDefined();
    expect(reads.map(made => made.length)).toEqual([2, 2]);
    // Of 300 seconds 20 are left, less what really passed.
    runsTime.skip(2_000);
    expect(stopped?.aborted).toBe(false);
    runsTime.skip(18_000);
    expect(stopped?.aborted).toBe(true);
    late.resolve([]);
    await expect(durable.runs().result(id)).rejects.toThrow("timeout");
  });
  expect(log).not.toContain("run not evaluated");
  expect(await outline(durable.database, id)).toEqual(["0 5"]);
  expect(world.requests).toHaveLength(1);
});

durableTest("a run whose time ends before its sources are asked ends as that, without a step", async ({ durable }) => {
  const { world, id, start } = await started(durable, root, 300_000);
  const log = await logged(async () => {
    await start();
    await expect(durable.runs().result(id)).rejects.toThrow("timeout");
  });
  expect(log).not.toContain("run not evaluated");
  expect(await outline(durable.database, id)).toEqual([]);
  expect(world.requests).toEqual([]);
  expect(world.leases.acquired).toBe(0);
});
