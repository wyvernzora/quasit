import { setTimeout as sleep } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { asAdmin, randomName } from "../../../../store-postgres/test/database.js";
import { heldRuns } from "../../../dist/durable/held.js";
import type { RunsDatabase } from "../../../dist/durable/start-up/database.js";
import { durableProcess } from "../../support/durable/child.ts";
import { marks, storedRun } from "../../support/durable/recorded.ts";

/** A process that holds the runs `ids`, none of which has begun, after two failed launches. */
async function heldAfterFailures(database: string, ids: readonly string[]) {
  const first = durableProcess();
  await first.ask("open", database);
  for (const id of ids) {
    await first.ask("start", id);
  }
  await first.kill();
  const second = durableProcess();
  await second.ask("reopen", database);
  await second.kill();
  const held = durableProcess();
  await held.ask("reopen", database);
  expect(await held.ask("state")).toMatchObject({ reason: "failed_launches" });
  return held;
}

it("a close of held runs lets a cancellation accepted before it end first", async () => {
  const database = randomName("quasit_test");
  const held = await heldAfterFailures(database, ["bad"]);
  expect(await held.ask("cancelAndClose", "bad")).toMatchObject({ id: "bad", status: "CANCELLED" });
  expect(await marks(database)).toBe(0);
  expect(await storedRun(database, "bad")).toMatchObject({ status: "CANCELLED" });
});

it("cancelling a held run that had succeeded or failed leaves the failed launches marked", async () => {
  const database = randomName("quasit_test");
  const held = await heldAfterFailures(database, ["SUCCESS", "ERROR"]);
  for (const status of ["SUCCESS", "ERROR"]) {
    await asAdmin("UPDATE dbos.workflow_status SET status = $1 WHERE workflow_uuid = $1", database, [status]);
    expect(await held.ask("cancel", status)).toMatchObject({ status });
  }
  expect(await marks(database)).toBe(2);
});

/** Held runs over a library whose list answers `listed`, with what tells whether the database was let go of. */
function heldOver(listed: Promise<never>) {
  const close = vi.fn(() => Promise.resolve());
  const client = { listWorkflows: () => listed };
  const database = { client, close } as unknown as RunsDatabase;
  const hold = { reason: "requested", runs: [] } as const;
  return { runs: heldRuns({ database, epoch: "e", hold, release: () => undefined }), close };
}

it("a close of held runs waits for a call it accepted no longer than its grace", async () => {
  const { runs, close } = heldOver(new Promise<never>(() => undefined));
  void runs.list({});
  const closed = runs.close(20).then(() => "closed");
  expect(await Promise.race([closed, sleep(2_000, "waiting")])).toBe("closed");
  expect(close).toHaveBeenCalledTimes(1);
});

it("a call that failed before a close of held runs does not fail the close", async () => {
  const { runs, close } = heldOver(Promise.reject(new Error("The database is away")));
  await expect(runs.list({})).rejects.toThrow("The database is away");
  await expect(runs.close(1_000)).resolves.toBeUndefined();
  expect(close).toHaveBeenCalledTimes(1);
});
