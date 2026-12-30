import { randomUUID } from "node:crypto";

import { expect, it } from "vitest";

import { executionEnd } from "../../dist/durable/library.js";
import { longGraceMs, promptly } from "../support/durable/closing.ts";
import { patience, statusOf } from "../support/durable/hosted.ts";
import { launchedLibrary } from "../support/durable/library.ts";
import { executed, hold, release } from "../support/durable/recorded.ts";
import { durableTest } from "../support/durable/test.ts";
import type { DurableWorker } from "../support/durable/worker.ts";
import { asAdmin } from "../support/store/admin.ts";

/** Note each execution that the library lists from now until its next launch, with the promise it lists it with. */
function listed() {
  const library = launchedLibrary();
  const register = library.registerRunningWorkflow.bind(library);
  const executions: { entry: ReturnType<typeof register>; atFirst: Promise<unknown> }[] = [];
  library.registerRunningWorkflow = (...given) => {
    const entry = register(...given);
    executions.push({ entry, atFirst: entry.promise });
    return entry;
  };
  return { executions, running: library.runningWorkflowMap };
}

const start = async (durable: DurableWorker) => {
  const id = randomUUID();
  await hold(durable.database, id);
  await durable.runs().start({ id, input: id, timeoutMs: 600_000, attributes: {} });
  return id;
};

durableTest(
  "the library lists an execution with a promise of its own until it has stored its end",
  async ({ durable }) => {
    durable.runs().ready();
    const { executions, running } = listed();
    const id = await start(durable);
    await expect.poll(() => running.get(id), patience).toHaveLength(1);
    const [execution] = executions;
    expect(running.get(id)).toEqual([execution?.entry]);
    expect(execution?.entry.promise).not.toBe(execution?.atFirst);
    await release(durable.database, id);
    await execution?.entry.promise;
    expect(running.has(id)).toBe(false);
    expect(await statusOf(durable.database, id)).toBe("SUCCESS");
  },
);

durableTest("each of two executions of a run waits for its own end, also when both begin late", async ({ durable }) => {
  await durable.runs().close(longGraceMs);
  await durable.launch();
  const { running } = listed();
  const id = await start(durable);
  await expect.poll(() => running.get(id), patience).toHaveLength(1);
  // As when the run is resumed: the library takes it off the queue again, beside the execution that waits to begin.
  const requeue = "UPDATE dbos.workflow_status SET status = 'ENQUEUED', owner_xid = NULL WHERE workflow_uuid = $1";
  await asAdmin(requeue, durable.database, [id]);
  await expect.poll(() => running.get(id), patience).toHaveLength(2);
  const [first, second] = running.get(id) ?? [];
  durable.runs().ready();
  // The first has lost the run to the second, whose step is held.
  await expect.poll(() => running.get(id), patience).toEqual([second]);
  expect(first).not.toBe(second);
  await expect.poll(() => executed(durable.database, id), patience).toContain("second");
  expect(await promptly(durable.runs().close(50))).toEqual({ status: "abandoned", count: 1 });
  await release(durable.database, id);
  await expect.poll(() => durable.launch().then(() => "launched", String), patience).toBe("launched");
  durable.runs().ready();
  await durable.runs().result(id);
});

it("an execution that the library does not list is refused", () => {
  expect(() => executionEnd("none")).toThrow("does not know of this execution");
});
