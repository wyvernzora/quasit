import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";

import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { codes, type JsonObject } from "@quasit/core";

import { clocks, scheduled, scheduleServer } from "../support/schedule-workspace.js";
import { put } from "../support/server-workspace.js";
import { gate, named, triggerFiles } from "../support/trigger-workspace.js";

const history = vi.hoisted(() => ({
  /** Called as each run's header is written, before the run is admitted. */
  onCreate: undefined as (() => void) | undefined,
}));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return {
    ...actual,
    inMemoryRunStore() {
      const store = actual.inMemoryRunStore();
      return {
        ...store,
        create(header: Parameters<typeof store.create>[0]) {
          history.onCreate?.();
          return store.create(header);
        },
      };
    },
  };
});

beforeEach(() => {
  history.onCreate = undefined;
});

const minute = 60000;

test("nothing runs at start-up, and the first run starts at the next matching minute with that time", async () => {
  clocks("2027-01-01T00:01:00.000Z");
  const t = await scheduleServer(scheduled('{ cron: "* * * * *" }'));
  await vi.advanceTimersByTimeAsync(minute - 1);
  expect(t.fired).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  await t.settle();
  expect(t.fired).toEqual([
    { workflow: "flow", at: "2027-01-01T00:02:00.000Z", scheduledAt: "2027-01-01T00:02:00.000Z" },
  ]);
  const runId = String(t.entries[0]?.runId);
  expect(t.entries).toEqual([
    { level: "info", msg: "run started", ...named("flow#schedule"), runId },
    { level: "info", msg: "run finished", ...named("flow#schedule"), runId, outcome: "succeeded" },
  ]);
  const input = { items: [{ scheduledAt: "2027-01-01T00:02:00.000Z" }] };
  expect(t.inputs.flow).toEqual([input]);
  const trace = await t.server.engine.runs.read(runId);
  expect(trace?.events[0]).toMatchObject({ type: "started", name: "flow", input: { value: input } });
  // A schedule trigger keeps no trigger state.
  expect(t.gets()).toBe(0);
  expect(t.sets).toEqual([]);
});

test("each matching time starts one run with the time it names, even when its timer wakes late", async () => {
  clocks("2027-01-01T00:05:00.000Z");
  const t = await scheduleServer(scheduled('{ cron: "*/10 * * * *" }'));
  await vi.advanceTimersByTimeAsync(5 * minute);
  await t.settle();
  // One millisecond before 00:20 the clock jumps seven seconds, so the timer pending for 00:20 fires at 00:20:07.
  await vi.advanceTimersByTimeAsync(10 * minute - 1);
  vi.setSystemTime(Date.now() + 7000);
  await vi.advanceTimersByTimeAsync(1);
  await t.settle();
  await vi.advanceTimersByTimeAsync(10 * minute - 7000);
  await t.settle();
  expect(t.fired.map(({ at, scheduledAt }) => [at, scheduledAt])).toEqual([
    ["2027-01-01T00:10:00.000Z", "2027-01-01T00:10:00.000Z"],
    ["2027-01-01T00:20:07.000Z", "2027-01-01T00:20:00.000Z"],
    ["2027-01-01T00:30:00.000Z", "2027-01-01T00:30:00.000Z"],
  ]);
  expect(t.count("run finished")).toBe(3);
});

test("a time is skipped while a run is active, also after its timeout until the driver lets go", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const held = Promise.withResolvers<JsonObject>();
  const files = scheduled('{ cron: "* * * * *" }');
  files["tasks/flow/task.yaml"] = String(files["tasks/flow/task.yaml"]) + "limits: { timeoutMs: 90000 }\n";
  // The first run ignores its cancellation and holds until released.
  const t = await scheduleServer(files, { handlers: { flow: () => (t.calls("flow") === 1 ? held.promise : {}) } });
  onTestFinished(() => {
    held.resolve({});
  });
  await vi.advanceTimersByTimeAsync(30000);
  await t.until(() => t.calls("flow") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  expect(t.entries.map(entry => entry.msg)).toEqual(["run started", "tick skipped"]);
  // The run times out at 00:02:30, and its driver still holds it at 00:03.
  await vi.advanceTimersByTimeAsync(30000);
  await t.until(() => t.count("run finished") === 1);
  expect(t.entries.at(-1)).toMatchObject({ level: "error", msg: "run finished", outcome: codes.timeout });
  await vi.advanceTimersByTimeAsync(30000);
  expect(t.entries.filter(entry => entry.msg === "tick skipped")).toEqual([
    { level: "info", msg: "tick skipped", ...named("flow#schedule"), reason: "running" },
    { level: "info", msg: "tick skipped", ...named("flow#schedule"), reason: "running" },
  ]);
  expect(t.times()).toEqual(["2027-01-01T00:01:00.000Z"]);
  held.resolve({});
  const runId = String(t.entries[0]?.runId);
  while ((await t.server.engine.runs.read(runId))?.status === "running") {
    await setImmediate();
  }
  for (let turn = 0; turn < 5; turn++) {
    await setImmediate();
  }
  await vi.advanceTimersByTimeAsync(minute);
  await t.settle();
  expect(t.times()).toEqual(["2027-01-01T00:01:00.000Z", "2027-01-01T00:04:00.000Z"]);
});

test("a matching time while the previous run is still being admitted is skipped", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  history.onCreate = () => {
    history.onCreate = undefined;
    vi.advanceTimersByTime(minute);
  };
  const t = await scheduleServer(scheduled('{ cron: "* * * * *" }'));
  await vi.advanceTimersByTimeAsync(30000);
  await t.settle();
  expect(t.entries.map(entry => entry.msg)).toEqual(["tick skipped", "run started", "run finished"]);
  expect(t.times()).toEqual(["2027-01-01T00:01:00.000Z"]);
});

test("with overlap a matching time starts a run while the previous one is still active", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const runs = [gate(), gate()];
  const t = await scheduleServer(scheduled('{ cron: "* * * * *" }', ", overlap: true"), {
    handlers: { flow: (_, signal) => runs[t.calls("flow") - 1]?.hold(signal) ?? {} },
  });
  await vi.advanceTimersByTimeAsync(30000);
  await t.until(() => t.calls("flow") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.calls("flow") === 2);
  expect(t.times()).toEqual(["2027-01-01T00:01:00.000Z", "2027-01-01T00:02:00.000Z"]);
  expect(t.count("run started")).toBe(2);
  expect(t.count("run finished")).toBe(0);
  expect(t.count("tick skipped")).toBe(0);
});

test("a stall past three matching times fires once, for the latest, then waits for the next time", async () => {
  clocks("2027-01-01T00:01:00.000Z");
  const t = await scheduleServer(scheduled('{ cron: "*/5 * * * *" }'));
  await vi.advanceTimersByTimeAsync(4 * minute - 1);
  // The timer for 00:05 wakes at 00:16, past 00:05, 00:10 and 00:15.
  vi.setSystemTime(Date.now() + 11 * minute);
  await vi.advanceTimersByTimeAsync(1);
  await t.settle();
  await vi.advanceTimersByTimeAsync(4 * minute - 1);
  expect(t.fired).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  await t.settle();
  expect(t.fired.map(({ at, scheduledAt }) => [at, scheduledAt])).toEqual([
    ["2027-01-01T00:16:00.000Z", "2027-01-01T00:15:00.000Z"],
    ["2027-01-01T00:20:00.000Z", "2027-01-01T00:20:00.000Z"],
  ]);
  expect(t.count("tick skipped")).toBe(0);
});

test("a stall that ends exactly on a matching time fires once, for that time", async () => {
  clocks("2027-01-01T00:01:00.000Z");
  const t = await scheduleServer(scheduled('{ cron: "*/5 * * * *" }'));
  await vi.advanceTimersByTimeAsync(4 * minute - 1);
  // The timer for 00:05 wakes at 00:15:00.000 exactly, past 00:05 and 00:10.
  vi.setSystemTime(Date.now() + 10 * minute);
  await vi.advanceTimersByTimeAsync(1);
  await t.settle();
  await vi.advanceTimersByTimeAsync(minute);
  expect(t.fired).toEqual([
    { workflow: "flow", at: "2027-01-01T00:15:00.000Z", scheduledAt: "2027-01-01T00:15:00.000Z" },
  ]);
  expect(t.count("tick skipped")).toBe(0);
});

test("a refused run leaves the trigger firing at the next matching time", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const files = scheduled('{ cron: "* * * * *" }');
  const t = await scheduleServer(files);
  await rm(join(t.workspace, "tasks/flow"), { recursive: true });
  await vi.advanceTimersByTimeAsync(30000);
  await t.settle();
  expect(t.entries).toMatchObject([
    { level: "error", msg: "run refused", ...named("flow#schedule"), error: codes.unavailable },
  ]);
  await put(t.workspace, files);
  await vi.advanceTimersByTimeAsync(minute);
  await t.settle();
  expect(t.entries.map(entry => entry.msg)).toEqual(["run refused", "run started", "run finished"]);
  expect(t.times()).toEqual(["2027-01-01T00:01:00.000Z", "2027-01-01T00:02:00.000Z"]);
  expect(t.sets).toEqual([]);
});

test("after close no run starts and no timer is left", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const t = await scheduleServer(scheduled('{ cron: "* * * * *" }'));
  await vi.advanceTimersByTimeAsync(30000);
  await t.settle();
  const closing = t.server.close({ graceMs: 0 });
  await vi.advanceTimersByTimeAsync(10 * minute);
  await closing;
  expect(t.times()).toEqual(["2027-01-01T00:01:00.000Z"]);
  expect(t.entries.map(entry => entry.msg)).toEqual(["run started", "run finished"]);
  expect(vi.getTimerCount()).toBe(0);
});

test("a close in the turn that opened the server leaves no schedule timer", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const t = await scheduleServer(scheduled('{ cron: "* * * * *" }'));
  await t.server.close({ graceMs: 0 });
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(10 * minute);
  expect(t.fired).toEqual([]);
});

test("a log sink that closes the server as a time is skipped leaves no timer", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const run = gate();
  let closing: Promise<void> | undefined;
  const t = await scheduleServer(scheduled('{ cron: "* * * * *" }'), {
    handlers: { flow: (_, signal) => run.hold(signal) },
    log(entry) {
      if (entry.msg === "tick skipped") {
        closing = t.server.close({ graceMs: 0 });
      }
    },
  });
  await vi.advanceTimersByTimeAsync(30000);
  await t.until(() => t.calls("flow") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await closing;
  expect(t.count("tick skipped")).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

test("a schedule trigger and a polled trigger on one workflow keep separate skip state", async () => {
  clocks("2027-01-01T00:00:30.000Z");
  const files = triggerFiles({
    flow: '[{ source: schedule, with: { cron: "* * * * *" } }, { source: claim, every: 60 }]',
  });
  const runs = [gate(), gate()];
  const t = await scheduleServer(files, {
    handlers: {
      claim: () => ({ items: ["polled"] }),
      flow: (_, signal) => runs[t.calls("flow") - 1]?.hold(signal) ?? {},
    },
  });
  // The polled trigger ticks at 00:00:30 and every minute after, the schedule at each full minute.
  await vi.advanceTimersByTimeAsync(0);
  await t.until(() => t.calls("flow") === 1);
  await vi.advanceTimersByTimeAsync(30000);
  await t.until(() => t.calls("flow") === 2);
  await vi.advanceTimersByTimeAsync(minute);
  const skipped = t.entries.filter(entry => entry.msg === "tick skipped");
  expect(skipped).toEqual([
    { level: "info", msg: "tick skipped", ...named("flow#claim"), reason: "running" },
    { level: "info", msg: "tick skipped", ...named("flow#schedule"), reason: "running" },
  ]);
  expect(t.inputs.flow).toEqual([{ items: ["polled"] }, { items: [{ scheduledAt: "2027-01-01T00:01:00.000Z" }] }]);
  expect(t.calls("claim")).toBe(1);
});
