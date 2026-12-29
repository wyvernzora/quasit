import { expect, it } from "vitest";

import { asAdmin, randomName } from "../../../store-postgres/test/database.js";
import { durableProcess } from "../support/durable/child.ts";
import { executed, hold, release, storedRun } from "../support/durable/recorded.ts";

const patience = { timeout: 10_000 };

it("a run whose process was killed in its second step is completed by the next launch under its ID", async () => {
  const database = randomName("quasit_test");
  const killed = durableProcess();
  await killed.ask("open", database);
  await killed.ask("ready");
  await hold(database, "one");
  await killed.ask("start", "one", { input: "x" });
  await expect.poll(() => executed(database, "one"), patience).toEqual(["first", "second"]);
  await killed.kill();
  expect(await storedRun(database, "one")).toMatchObject({ status: "PENDING" });
  await release(database, "one");
  const next = durableProcess();
  await next.ask("reopen", database);
  await next.ask("ready");
  await expect.poll(() => storedRun(database, "one"), patience).toMatchObject({ status: "SUCCESS" });
  expect(await next.ask("result", "one")).toBe("x 1 2");
  expect(await executed(database, "one")).toEqual(["first", "second", "second"]);
  expect(await next.ask("list", "", { id: "one" })).toMatchObject([{ status: "SUCCESS", attempts: 2 }]);
});

it("a run is taken up again 100 times and then given up", async () => {
  const database = randomName("quasit_test");
  const killed = durableProcess();
  await killed.ask("open", database);
  await killed.ask("start", "last");
  await killed.ask("start", "spent");
  await killed.kill();
  const attempts = "UPDATE dbos.workflow_status SET recovery_attempts = $2 WHERE workflow_uuid = $1";
  await asAdmin(attempts, database, ["last", 100]);
  await asAdmin(attempts, database, ["spent", 101]);
  const next = durableProcess();
  await next.ask("reopen", database);
  await next.ask("ready");
  expect(await next.ask("result", "last")).toBe("last 1 2");
  await expect
    .poll(() => storedRun(database, "spent"), patience)
    .toMatchObject({ status: "MAX_RECOVERY_ATTEMPTS_EXCEEDED" });
  expect(await executed(database, "spent")).toEqual([]);
});
