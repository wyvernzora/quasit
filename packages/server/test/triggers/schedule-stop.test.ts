import { setImmediate } from "node:timers/promises";

import { Cron } from "croner";
import { expect, test, vi } from "vitest";

import { type Engine, inMemoryTriggerStore, type RunHandle } from "@quasit/core";

import { startScheduler } from "../../src/triggers/scheduler.js";
import { clocks } from "../support/schedule-workspace.js";

test("stop waits for a run that a schedule asked for and the engine has not admitted yet", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const admitted = Promise.withResolvers<RunHandle>();
  const settled = Promise.withResolvers<undefined>();
  const start = vi.fn(() => admitted.promise);
  const engine = { start } as unknown as Engine;
  const schedule = new Cron("* * * * *", { mode: "5-part", fixedTimeRule: "no-wildcard", timezone: "UTC" });
  const trigger = { id: "flow#schedule", name: "flow", task: "flow", input: {}, overlap: false, config: "", schedule };
  const scheduler = startScheduler({ engine, store: inMemoryTriggerStore(), log: () => 0 }, [trigger]);
  await vi.advanceTimersByTimeAsync(30000);
  expect(start).toHaveBeenCalledTimes(1);
  let stopped = false;
  const stopping = scheduler.stop().then(() => (stopped = true));
  for (let turn = 0; turn < 5; turn++) {
    await setImmediate();
  }
  expect(stopped).toBe(false);
  const result = Promise.resolve({ runId: "r1", output: {} });
  admitted.resolve({ runId: "r1", result, settled: settled.promise });
  for (let turn = 0; turn < 5; turn++) {
    await setImmediate();
  }
  expect(stopped).toBe(false);
  settled.resolve(undefined);
  await expect(stopping).resolves.toBe(true);
});
