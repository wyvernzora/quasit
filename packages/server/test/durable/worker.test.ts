import { expect } from "vitest";

import { asAdmin, databaseUrl, randomName } from "../../../store-postgres/test/database.js";
import { openDurableRuns } from "../../dist/durable/runs.js";
import { durableTest } from "../support/durable/test.ts";
import { openDurableWorker } from "../support/durable/worker.ts";

durableTest("a process that has a worker refuses a second and creates nothing for it", async ({ durable }) => {
  const second = randomName("quasit_test");
  expect(second).not.toBe(durable.database);
  await expect(openDurableWorker(second)).rejects.toThrow("This process already has a durable worker");
  expect((await asAdmin("SELECT FROM pg_database WHERE datname = $1", undefined, [second])).rowCount).toBe(0);
});

durableTest("durable runs are refused a second time while they are open", async ({ durable }) => {
  const second = openDurableRuns({ url: databaseUrl(durable.database), body: () => Promise.resolve("") });
  await expect(second).rejects.toThrow("This process already has durable runs open");
});
