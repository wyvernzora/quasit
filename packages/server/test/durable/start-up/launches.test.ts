import { setImmediate } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { asAdmin, randomName } from "../../../../store-postgres/test/database.js";
import { onProbation, probationMs, probationWindowMs } from "../../../dist/durable/start-up/launches.js";
import { durableProcess } from "../../support/durable/child.ts";
import { fakeClock } from "../../support/durable/clock.ts";
import { storedRun } from "../../support/durable/recorded.ts";

it("a launch is on probation for 5 minutes, and two that fail within 15 hold the runs", () => {
  expect([probationMs, probationWindowMs]).toEqual([300_000, 900_000]);
});

it("a probation whose pass cannot be recorded is tried again after another, and one that passed is over", async () => {
  const clock = fakeClock();
  const pass = vi.fn(() => Promise.resolve()).mockRejectedValueOnce(new Error("The database is away"));
  onProbation(clock, pass);
  for (const calls of [1, 2, 2]) {
    clock.advance(probationMs);
    await setImmediate();
    expect(pass).toHaveBeenCalledTimes(calls);
  }
});

it("a probation called off while its pass is being recorded does not start again when that fails", async () => {
  const clock = fakeClock();
  const recording = Promise.withResolvers<undefined>();
  const pass = vi.fn(() => recording.promise.then(() => undefined));
  const callOff = onProbation(clock, pass);
  clock.advance(probationMs);
  callOff();
  recording.reject(new Error("The database is away"));
  await setImmediate();
  expect(clock.armed()).toBe(0);
  expect(pass).toHaveBeenCalledTimes(1);
});

it("a close calls off the probation", async () => {
  const server = durableProcess();
  await server.ask("open", randomName("quasit_test"), { beginsAt: 0 });
  expect(await server.ask("armed")).toBe(1);
  await server.ask("closeRuns", "0");
  expect(await server.ask("armed")).toBe(0);
});

it("a close that cannot delete the mark says so, with the library shut down and the process free to launch", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database);
  await asAdmin("DROP TABLE quasit_durable_launches", database);
  await expect(server.ask("closeRuns", "0")).rejects.toThrow('"quasit_durable_launches" does not exist');
  await expect(server.ask("workflows")).rejects.toThrow("`DBOS.launch()` must be called before");
  await expect(server.ask("launch")).resolves.toBeUndefined();
});

it("opening that fails once the library is launched shuts it down", async () => {
  const database = randomName("quasit_test");
  const first = durableProcess();
  await first.ask("open", database);
  await first.ask("start", "one");
  await first.ask("cancel", "one");
  await first.ask("closeRuns", "0");
  const server = durableProcess();
  expect(await server.ask("failThenHold", database)).toBe("Error: The clock is broken");
  const enqueue = "UPDATE dbos.workflow_status SET status = 'ENQUEUED', recovery_attempts = 0 WHERE workflow_uuid = $1";
  await asAdmin(enqueue, database, ["one"]);
  // Time for many polls of the queue, were the library still launched.
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(await storedRun(database, "one")).toMatchObject({ status: "ENQUEUED", recovery_attempts: "0" });
});
