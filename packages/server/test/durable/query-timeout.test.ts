import { expect, it } from "vitest";

import { randomName } from "../support/store/database.js";
import { durableProcess } from "../support/durable/child.ts";
import { holdLock } from "../support/durable/lock.ts";

it("a list that the database does not answer fails once the launch's query timeout has passed", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database, { queryTimeoutMs: 700 });
  const unlock = await holdLock(database, "BEGIN; LOCK TABLE dbos.workflow_status");
  await expect(server.ask("list")).rejects.toThrow("exceeding its 700ms statement timeout");
  await unlock();
  expect(await server.ask("list")).toEqual([]);
});
