import { expect } from "vitest";

import { asAdmin } from "../../../store-postgres/test/database.js";
import { executed, hold, release, storedRun } from "../support/durable/recorded.ts";
import { durableTest } from "../support/durable/test.ts";

const run = (id: string) => ({ id, input: id, timeoutMs: 600_000, attributes: {} });

durableTest("a running run is cancelled by its ID, one that has ended is left as it is", async ({ durable }) => {
  const runs = durable.runs();
  runs.ready();
  await hold(durable.database, "stopped");
  await runs.start(run("stopped"));
  await expect.poll(() => executed(durable.database, "stopped"), { timeout: 10_000 }).toEqual(["first", "second"]);
  expect(await runs.cancel("stopped")).toMatchObject({ id: "stopped", status: "CANCELLED" });
  await release(durable.database, "stopped");
  await expect(runs.result("stopped")).rejects.toThrow("cancelled");
  await runs.start(run("ended"));
  await runs.result("ended");
  expect(await runs.cancel("ended")).toMatchObject({ id: "ended", status: "SUCCESS" });
  expect(await runs.cancel("unknown")).toBeUndefined();
});

durableTest("a workflow that is not a run is not cancelled", async ({ durable: { database, runs } }) => {
  runs().ready();
  await hold(database, "foreign");
  await runs().start(run("foreign"));
  await expect.poll(() => executed(database, "foreign"), { timeout: 10_000 }).toEqual(["first", "second"]);
  await asAdmin("UPDATE dbos.workflow_status SET name = 'other' WHERE workflow_uuid = $1", database, ["foreign"]);
  expect(await runs().cancel("foreign")).toBeUndefined();
  expect(await storedRun(database, "foreign")).toMatchObject({ status: "PENDING" });
  await release(database, "foreign");
});

durableTest("a run of another application is not cancelled", async ({ durable: { database, runs } }) => {
  runs().ready();
  await hold(database, "theirs");
  await runs().start(run("theirs"));
  await expect.poll(() => executed(database, "theirs"), { timeout: 10_000 }).toEqual(["first", "second"]);
  const moved = "UPDATE dbos.workflow_status SET application_name = 'other' WHERE workflow_uuid = $1";
  await asAdmin(moved, database, ["theirs"]);
  expect(await runs().cancel("theirs")).toBeUndefined();
  expect(await runs().list({ id: "theirs" })).toEqual([]);
  expect(await storedRun(database, "theirs")).toMatchObject({ status: "PENDING" });
  await release(database, "theirs");
});
