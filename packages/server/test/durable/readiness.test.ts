import { expect, it } from "vitest";

import { randomName } from "../support/store/database.js";
import { durableProcess } from "../support/durable/child.ts";
import { storedRun } from "../support/durable/recorded.ts";

const patience = { timeout: 10_000 };

/** The run was taken off the queue this often, the last time by a process that has not ended it. */
const taken = (attempts: string) => ({ status: "PENDING", recovery_attempts: attempts });

it("no run begins before the server is ready, recovered or new, and a close before that leaves it pending", async () => {
  const database = randomName("quasit_test");
  const first = durableProcess();
  await first.ask("open", database);
  await first.ask("start", "recovered");
  await expect.poll(() => storedRun(database, "recovered"), patience).toMatchObject(taken("1"));
  const closing = performance.now();
  expect(await first.ask("closeRuns", "15000")).toEqual({ status: "stopped" });
  // It does not wait for what has not begun.
  expect(performance.now() - closing).toBeLessThan(10_000);
  // Nor does a ready that comes after the close let it begin.
  await first.ask("ready");
  expect(await first.ask("begun")).toEqual([]);
  expect(await storedRun(database, "recovered")).toMatchObject(taken("1"));
  const second = durableProcess();
  await second.ask("reopen", database);
  await expect.poll(() => storedRun(database, "recovered"), patience).toMatchObject(taken("2"));
  // The library calls the body of what it took before it looks at the queue again.
  await second.ask("start", "new");
  await expect.poll(() => storedRun(database, "new"), patience).toMatchObject(taken("1"));
  expect(await second.ask("begun")).toEqual([]);
  await second.ask("ready");
  expect(await second.ask("result", "recovered")).toBe("recovered 1 2");
  expect(await second.ask("result", "new")).toBe("new 1 2");
});

it("a run cancelled while it waited does not begin, and asking whether it was leaves no step", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("start", "late", { timeoutMs: 300 });
  await expect.poll(() => storedRun(database, "late"), patience).toMatchObject({ status: "CANCELLED" });
  await server.ask("start", "other");
  await server.ask("ready");
  expect(await server.ask("result", "other")).toBe("other 1 2");
  expect(await server.ask("begun")).toEqual(["other"]);
  expect(await server.ask("steps", "late")).toEqual([]);
  expect(await server.ask("steps", "other")).toEqual(["first", "second"]);
});
