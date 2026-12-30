import { expect, it } from "vitest";

import { runTimeOf } from "../../../dist/durable/journal/workflow-time.js";
import { durableProcess } from "../../support/durable/child.ts";
import { executed, hold, storedRun, storedSteps } from "../../support/durable/recorded.ts";
import { randomName } from "../../support/store/database.js";

const patience = { timeout: 10_000 };
const timeoutMs = 600_000;
const largest = Number.MAX_SAFE_INTEGER;
const bodyFrom = new URL("../../support/durable/timed-process.ts", import.meta.url).href;
const launch = { concurrency: 1, bodyFrom };
const refused = "OutsideRunError: The time of a run is read only by its own run";
const inexact = "The library has no exact end of the run's time";

/** What the stored run says of its first claim. The library's table has no other trace of it. */
function timeIn(row: Record<string, unknown> | undefined) {
  const capAt = Number(row?.workflow_deadline_epoch_ms);
  return { claimedAt: capAt - timeoutMs, capAt };
}

/** What each attempt at the run read, in order. */
const attempts = async (database: string, id: string) =>
  (await executed(database, id)).map(noted => JSON.parse(noted) as Record<string, unknown>);

it("recovering a pending queue item retains the original cap", async () => {
  const database = randomName("quasit_test");
  const full = durableProcess();
  await full.ask("open", database, launch);
  // It takes the only place, so the run stays in the queue. It never begins, since this process is never ready.
  await full.ask("start", "first");
  await expect.poll(() => storedRun(database, "first"), patience).toMatchObject({ status: "PENDING" });
  await full.ask("start", "one", { timeoutMs });
  await full.ask("cancel", "first");
  // Not killed: after two launches that ended so, the next would hold the runs.
  await full.ask("closeRuns", "0");
  const queued = await storedRun(database, "one");
  expect(queued).toMatchObject({ status: "ENQUEUED", recovery_attempts: "0", workflow_deadline_epoch_ms: null });
  await hold(database, "one");

  const claimedAfter = Date.now();
  const claiming = durableProcess();
  await claiming.ask("reopen", database, launch);
  await expect.poll(() => storedRun(database, "one"), patience).toMatchObject({ status: "PENDING" });
  const claimed = await storedRun(database, "one");
  const time = timeIn(claimed);
  expect(time.claimedAt).toBeGreaterThanOrEqual(claimedAfter);
  expect(time.claimedAt).toBeLessThanOrEqual(Date.now());
  await claiming.ask("ready");
  await expect.poll(() => attempts(database, "one"), patience).toMatchObject([{ time }]);
  await claiming.kill();
  expect(await storedRun(database, "one")).toMatchObject({ status: "PENDING", recovery_attempts: "1" });

  const recovering = durableProcess();
  await recovering.ask("reopen", database, launch);
  await recovering.ask("ready");
  await expect.poll(() => attempts(database, "one"), patience).toHaveLength(2);
  expect(await attempts(database, "one")).toMatchObject([{ time }, { time }]);
  const recovered = await storedRun(database, "one");
  expect(recovered).toMatchObject({ recovery_attempts: "2" });
  // Or this would not tell the first claim from the other moments that are stored.
  expect(recovered?.started_at_epoch_ms).not.toBe(claimed?.started_at_epoch_ms);
  expect(Number(queued?.created_at)).not.toBe(time.claimedAt);
});

it("reading a cap leaves discovery at zero, and only its own run reads one that is exact", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database, launch);
  await server.ask("ready");
  await server.ask("start", "one", { timeoutMs });
  await server.ask("result", "one");
  const time = timeIn(await storedRun(database, "one"));
  expect((await storedSteps(database, "one")).slice(0, 2)).toEqual([
    [0, "3:discovery"],
    [1, "step"],
  ]);
  expect(await attempts(database, "one")).toEqual([
    { time, inStep: refused, inForeign: [refused, `Error: ${inexact}`], outside: refused },
  ]);

  await server.ask("start", "endless", { timeoutMs: largest });
  await expect(server.ask("result", "endless")).rejects.toThrow(inexact);
});

it("the time of a run is its deadline and that less its timeout, zero included", () => {
  expect(runTimeOf(1000, 1000, 400)).toEqual({ claimedAt: 600, capAt: 1000 });
  expect(() => runTimeOf(1000, 1000, 0)).not.toThrow();
  expect(runTimeOf(1000, 1000, 0)).toEqual({ claimedAt: 1000, capAt: 1000 });
});

it.each([
  ["another deadline is stored", 1000, 1001, 400],
  ["the attempt was given no deadline", undefined, 1000, 400],
  ["no timeout is stored", 1000, 1000, undefined],
  ["the deadline may have been cut down", largest, largest, 400],
  ["the timeout is the largest exact integer", 1000, 1000, largest],
  ["the timeout is more than the deadline", 1000, 1000, 1001],
  ["the timeout is negative", 1000, 1000, -1],
  ["the deadline has a fraction", 1000.5, 1000.5, 400],
  ["the timeout has a fraction", 1000, 1000, 400.5],
])("a run has no time when %s", (_, capAt, storedCapAt, timeout) => {
  expect(() => runTimeOf(capAt, storedCapAt, timeout)).toThrow(inexact);
});
