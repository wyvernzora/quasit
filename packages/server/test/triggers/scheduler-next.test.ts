import { setImmediate } from "node:timers/promises";

import { Cron } from "croner";
import { expect, onTestFinished, test, vi } from "vitest";

import { type Engine, inMemoryTriggerStore } from "@quasit/core";

import { startScheduler } from "../../src/triggers/scheduler.js";
import type { PolledTrigger, ScheduleTrigger } from "../../src/triggers/server-trigger.js";
import { clocks } from "../support/schedule-workspace.js";

const minute = 60000;
const start = Date.parse("2027-01-01T00:00:30.000Z");

const polled: PolledTrigger = {
  id: "flow#claim",
  name: "flow",
  task: "flow",
  input: {},
  overlap: false,
  config: "polled",
  source: "claim",
  everyMs: minute,
  settings: {},
  stateKey: "flow#claim",
};

const schedule = new Cron("*/5 * * * *", { mode: "5-part", fixedTimeRule: "no-wildcard", timezone: "UTC" });
const timed: ScheduleTrigger = {
  id: "flow#schedule",
  name: "flow",
  task: "flow",
  input: {},
  overlap: false,
  config: "",
  schedule,
};

/**
 * A scheduler over an engine whose every poll returns no items at once, so no tick waits on another. `polledAt` lists
 * the wall-clock time of each poll.
 */
function scheduler(...triggers: (PolledTrigger | ScheduleTrigger)[]) {
  const result = Promise.resolve({ runId: "r", output: { items: [] } });
  const polledAt: number[] = [];
  const launch = vi.fn(() => {
    polledAt.push(Date.now());
    return Promise.resolve({ runId: "r", result, settled: Promise.resolve() });
  });
  const started = startScheduler(
    { engine: { start: launch } as unknown as Engine, store: inMemoryTriggerStore(), log: () => 0 },
    triggers,
  );
  onTestFinished(() => started.stop());
  return { scheduler: started, polls: () => launch.mock.calls.length, polledAt };
}

async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  for (let turn = 0; turn < 10; turn++) {
    await setImmediate();
  }
}

test("a polled trigger is next due at its start, and then an interval after each tick", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const { scheduler: running, polls } = scheduler(polled);
  expect(running.next(polled.id)).toBe(start);
  await advance(0);
  expect(polls()).toBe(1);
  expect(running.next(polled.id)).toBe(start + minute);
  await advance(minute);
  expect(polls()).toBe(2);
  expect(running.next(polled.id)).toBe(start + 2 * minute);
});

test.each([
  ["back", -3_600_000],
  ["forward", 3_600_000],
])(
  "after a step of the wall clock %s, a polled trigger is next due when its next poll then happens",
  async (_, step) => {
    clocks("2027-01-01T00:00:30.000Z");
    const { scheduler: running, polledAt } = scheduler(polled);
    await advance(0);
    await advance(minute / 2);
    vi.setSystemTime(Date.now() + step);
    const next = running.next(polled.id);
    await advance(minute / 2);
    expect(polledAt).toEqual([start, start + minute + step]);
    expect(next).toBe(start + minute + step);
  },
);

test("a schedule is next due at the next time its expression names, after each time it fires", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const { scheduler: running } = scheduler(timed);
  expect(running.next(timed.id)).toBe(Date.parse("2027-01-01T00:05:00.000Z"));
  await advance(5 * minute);
  expect(running.next(timed.id)).toBe(Date.parse("2027-01-01T00:10:00.000Z"));
  // A step of the wall clock back moves no time the schedule holds, so it answers that time and not a fresh one.
  vi.setSystemTime(new Date("2027-01-01T00:01:00.000Z"));
  expect(running.next(timed.id)).toBe(Date.parse("2027-01-01T00:10:00.000Z"));
});

test("a trigger that is not running, replaced away or stopped has no next time", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const { scheduler: running } = scheduler(polled, timed);
  expect(running.next("other")).toBeUndefined();
  running.replace([timed]);
  expect(running.next(polled.id)).toBeUndefined();
  expect(running.next(timed.id)).toBe(Date.parse("2027-01-01T00:05:00.000Z"));
  await running.stop();
  expect(running.next(timed.id)).toBeUndefined();
});
