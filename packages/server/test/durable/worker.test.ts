import { expect } from "vitest";

import { asAdmin, randomName } from "../../../store-postgres/test/database.js";
import { durableTest } from "../support/durable/test.ts";
import { openDurableWorker } from "../support/durable/worker.ts";

durableTest("a process that has a worker refuses a second and creates nothing for it", async ({ durable }) => {
  const second = randomName("quasit_test");
  expect(second).not.toBe(durable.database);
  await expect(openDurableWorker(second)).rejects.toThrow("This process already has a durable worker");
  expect((await asAdmin("SELECT FROM pg_database WHERE datname = $1", undefined, [second])).rowCount).toBe(0);
});
