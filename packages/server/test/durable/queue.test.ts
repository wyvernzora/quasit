import { expect, it } from "vitest";

import { asAdmin, randomName } from "../../../store-postgres/test/database.js";
import { durableProcess } from "../support/durable/child.ts";
import { executed, hold, release, storedRun } from "../support/durable/recorded.ts";
import { durableTest } from "../support/durable/test.ts";

durableTest("the queue is polled at the interval of the launch", async ({ durable }) => {
  // The library reads the interval from here. What it would use if given none is a second.
  const queues = await asAdmin("SELECT name, polling_interval_sec FROM dbos.queues", durable.database);
  expect(queues.rows).toEqual([{ name: "runs", polling_interval_sec: 0.02 }]);
});

it("a process executes no more runs at once than its concurrency", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database, { concurrency: 1 });
  await server.ask("ready");
  await hold(database, "one");
  await server.ask("start", "one");
  await server.ask("start", "two");
  await expect.poll(() => executed(database, "one"), { timeout: 10_000 }).toEqual(["first", "second"]);
  // Time for many polls of the queue, in which a second run could begin.
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(await server.ask("begun")).toEqual(["one"]);
  await release(database, "one");
  expect(await server.ask("result", "two")).toBe("two 1 2");
});

it("a launch with a lower concurrency keeps to it from the first run it takes", async () => {
  const database = randomName("quasit_test");
  const ids = ["a", "b", "c", "d", "e"];
  const higher = durableProcess();
  await higher.ask("open", database, { concurrency: ids.length });
  for (const id of ids) {
    await hold(database, id);
    await higher.ask("start", id);
  }
  for (const id of ids) {
    await expect.poll(() => storedRun(database, id), { timeout: 10_000 }).toMatchObject({ status: "PENDING" });
  }
  await higher.ask("closeRuns", "0");
  const lower = durableProcess();
  await lower.ask("reopen", database, { concurrency: 1 });
  await lower.ask("ready");
  await expect.poll(() => lower.ask("begun"), { timeout: 10_000 }).not.toEqual([]);
  // Time for many polls of the queue, in which a second run could begin.
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(await lower.ask("begun")).toHaveLength(1);
  for (const id of ids) {
    await release(database, id);
  }
  for (const id of ids) {
    expect(await lower.ask("result", id)).toBe(`${id} 1 2`);
  }
});
