import { setImmediate } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";

import {
  codes,
  type Engine,
  inMemoryTriggerStore,
  type JsonObject,
  QuasitError,
  type TriggerStore,
} from "@quasit/core";

import { startScheduler } from "../../src/triggers/scheduler.js";
import type { PollOutcome } from "../../src/server/metrics.js";
import type { LogEntry } from "../../src/triggers/run.js";
import type { PolledTrigger } from "../../src/triggers/server-trigger.js";

const minute = 60000;

/**
 * A polled trigger of the workflow `id` that starts the task `id` from the source `claim`, whose settings name the
 * workflow. `config` stands for what the trigger was built from, so a replacement with another one restarts it.
 */
function polled(id: string, overlap = false, config = "first"): PolledTrigger {
  const settings = { of: id };
  return {
    id,
    name: id,
    task: id,
    input: {},
    overlap,
    config,
    source: "claim",
    everyMs: minute,
    settings,
    stateKey: id + "#claim",
  };
}

interface Call {
  readonly task: string;
  readonly input: JsonObject;
  readonly result: PromiseWithResolvers<{ runId: string; output: JsonObject }>;
  /** Resolved by the test only, so an execution that ignores cancellation is still running until then. */
  readonly settled: PromiseWithResolvers<undefined>;
}

/**
 * An engine that admits every start and leaves it running until the test ends it. A start with a signal, as a poll is,
 * has its result rejected as `cancelled` when the signal aborts, while its execution goes on until `stop`.
 */
function fakeEngine() {
  const calls: Call[] = [];
  const start = (task: string, input: JsonObject, options?: { signal?: AbortSignal }) => {
    const call = { task, input, result: Promise.withResolvers(), settled: Promise.withResolvers() } as Call;
    call.result.promise.catch(() => undefined);
    options?.signal?.addEventListener("abort", () => {
      call.result.reject(new QuasitError(codes.cancelled, "Cancelled"));
    });
    calls.push(call);
    const runId = "r" + String(calls.length);
    return Promise.resolve({ runId, result: call.result.promise, settled: call.settled.promise });
  };
  /** End the call with the output, its execution with it. */
  const end = (call: Call | undefined, output: JsonObject = {}) => {
    call?.result.resolve({ runId: "r", output });
    call?.settled.resolve(undefined);
  };
  const polls = () => calls.filter(call => call.task === "claim");
  /** The workflow each poll was for, in order. */
  const polledFor = () => polls().map(call => (call.input.settings as { of: string }).of);
  return { engine: { start } as unknown as Engine, calls, end, polls, polledFor };
}

/** Fake the scheduler's timers and the clock. Promises still settle on their own. */
function fakeTimers() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

/** Let every settled promise run its callbacks, without advancing the clock. */
async function flush() {
  for (let turn = 0; turn < 10; turn++) {
    await setImmediate();
  }
}

/** Run the timers due within `ms` and everything they set off. */
async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
}

function scheduled(first: readonly PolledTrigger[], store: TriggerStore = inMemoryTriggerStore()) {
  const fake = fakeEngine();
  const entries: LogEntry[] = [];
  const outcomes: PollOutcome[] = [];
  const scheduler = startScheduler(
    {
      engine: fake.engine,
      store,
      log: entry => entries.push(entry),
      poll: (_, outcome) => outcomes.push(outcome),
    },
    first,
  );
  onTestFinished(async () => {
    for (const call of fake.calls) {
      fake.end(call, { items: [] });
    }
    await scheduler.stop();
  });
  const seen = (msg: string) => entries.filter(entry => entry.msg === msg);
  const runs = () => fake.calls.filter(call => call.task !== "claim");
  return { ...fake, scheduler, entries, outcomes, seen, runs, store };
}

/** A trigger store holding `flow#claim` at cursor `c0`, whose next `set` waits until `release`. */
async function heldStore() {
  const store = inMemoryTriggerStore();
  await store.set("flow#claim", { cursor: "c0", polledAt: 5 });
  const gate = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  let held = false;
  const wrapped: TriggerStore = {
    get: id => store.get(id),
    async set(id, state) {
      if (!held) {
        held = true;
        entered.resolve(undefined);
        await gate.promise;
      }
      return store.set(id, state);
    },
  };
  const release = () => {
    gate.resolve(undefined);
  };
  return { store: wrapped, entered: entered.promise, release };
}

test("a replaced trigger polls no more and a new one polls at once and then at its interval", async () => {
  fakeTimers();
  const s = scheduled([polled("flow")]);
  await advance(0);
  s.end(s.polls()[0], { items: [] });
  s.scheduler.replace([polled("other")]);
  await advance(0);
  expect(s.polledFor()).toEqual(["flow", "other"]);
  for (const call of s.polls()) {
    s.end(call, { items: [] });
  }
  await advance(minute);
  for (const call of s.polls()) {
    s.end(call, { items: [] });
  }
  await advance(minute);
  expect(s.polledFor()).toEqual(["flow", "other", "other", "other"]);
});

test("a changed trigger that keeps its ID skips while the run it started before the replacement is active", async () => {
  fakeTimers();
  const s = scheduled([polled("flow")]);
  await advance(0);
  s.end(s.polls()[0], { items: [1] });
  await flush();
  const run = s.calls.find(call => call.task === "flow");
  expect(run).toBeDefined();
  s.scheduler.replace([polled("flow", false, "second")]);
  await advance(0);
  expect(s.seen("tick skipped")).toEqual([
    { level: "info", msg: "tick skipped", workflow: "flow", name: "flow", reason: "running" },
  ]);
  expect(s.polls()).toHaveLength(1);
  s.end(run);
  await advance(minute);
  expect(s.polls()).toHaveLength(2);
});

test("a changed trigger that keeps its ID and allows overlap polls at once beside the run it started before", async () => {
  fakeTimers();
  const s = scheduled([polled("flow", true)]);
  await advance(0);
  s.end(s.polls()[0], { items: [1] });
  await flush();
  s.scheduler.replace([polled("flow", true, "second")]);
  await advance(0);
  expect(s.seen("tick skipped")).toEqual([]);
  expect(s.polls()).toHaveLength(2);
});

test("a changed trigger's poll in flight is cancelled with its state untouched, and it waits for the source to stop", async () => {
  fakeTimers();
  const store = inMemoryTriggerStore();
  await store.set("flow#claim", { cursor: "c0", polledAt: 5 });
  const s = scheduled([polled("flow")], store);
  await advance(0);
  expect(s.polls()).toHaveLength(1);
  s.scheduler.replace([polled("flow", false, "second")]);
  await advance(0);
  expect(s.entries).toEqual([
    { level: "info", msg: "poll cancelled", workflow: "flow", name: "flow" },
    { level: "info", msg: "tick skipped", workflow: "flow", name: "flow", reason: "polling" },
  ]);
  await expect(store.get("flow#claim")).resolves.toEqual({ cursor: "c0", polledAt: 5 });
  s.polls()[0]?.settled.resolve(undefined);
  await advance(minute);
  expect(s.polls()).toHaveLength(2);
  expect(s.polls()[1]?.input).toEqual({ settings: { of: "flow" }, cursor: "c0" });
});

test("stop after a replacement still waits for a run that a replaced trigger started", async () => {
  fakeTimers();
  const s = scheduled([polled("flow")]);
  await advance(0);
  s.end(s.polls()[0], { items: [1] });
  await flush();
  const run = s.calls.find(call => call.task === "flow");
  s.scheduler.replace([]);
  let stopped = false;
  const stopping = s.scheduler.stop().then(() => (stopped = true));
  await flush();
  expect(stopped).toBe(false);
  // Its result is known, but its execution has not stopped yet.
  run?.result.resolve({ runId: "r", output: {} });
  await flush();
  expect(stopped).toBe(false);
  s.end(run);
  await expect(stopping).resolves.toBe(true);
});

test("a cursor write that ends after a replacement is put back, and its items start no run", async () => {
  fakeTimers();
  const held = await heldStore();
  const s = scheduled([polled("flow")], held.store);
  await advance(0);
  s.end(s.polls()[0], { items: [1], cursor: "c1" });
  await held.entered;
  s.scheduler.replace([]);
  held.release();
  await flush();
  expect(s.runs()).toEqual([]);
  await expect(held.store.get("flow#claim")).resolves.toEqual({ cursor: "c0", polledAt: 5 });
  expect(s.seen("poll cancelled")).toEqual([{ level: "info", msg: "poll cancelled", workflow: "flow", name: "flow" }]);
  expect(s.outcomes).toEqual(["cancelled"]);
});

test("a source that returns after a replacement starts no run and writes no state", async () => {
  fakeTimers();
  const store = inMemoryTriggerStore();
  await store.set("flow#claim", { cursor: "c0", polledAt: 5 });
  const set = vi.spyOn(store, "set");
  const s = scheduled([polled("flow")], store);
  await advance(0);
  // The source's items are in, but the tick sees them only after the replacement, in a later turn.
  s.end(s.polls()[0], { items: [1], cursor: "c1" });
  s.scheduler.replace([]);
  await flush();
  expect(s.runs()).toEqual([]);
  expect(set).not.toHaveBeenCalled();
  await expect(store.get("flow#claim")).resolves.toEqual({ cursor: "c0", polledAt: 5 });
  expect(s.seen("poll cancelled")).toEqual([{ level: "info", msg: "poll cancelled", workflow: "flow", name: "flow" }]);
  expect(s.outcomes).toEqual(["cancelled"]);
});

test("a changed trigger starts nothing from its old tick, and its new tick polls with the old cursor", async () => {
  fakeTimers();
  const held = await heldStore();
  const s = scheduled([polled("flow")], held.store);
  await advance(0);
  s.end(s.polls()[0], { items: [1], cursor: "c1" });
  await held.entered;
  s.scheduler.replace([polled("flow", false, "second")]);
  await advance(0);
  held.release();
  await flush();
  expect(s.runs()).toEqual([]);
  await expect(held.store.get("flow#claim")).resolves.toEqual({ cursor: "c0", polledAt: 5 });
  await advance(minute);
  expect(s.polls()).toHaveLength(2);
  expect(s.polls()[1]?.input).toEqual({ settings: { of: "flow" }, cursor: "c0" });
  expect(s.outcomes).toEqual(["skipped_polling", "cancelled"]);
});

test("an unchanged trigger keeps its poll in flight and its interval, and names its new name from then on", async () => {
  fakeTimers();
  const s = scheduled([polled("flow")]);
  await advance(0);
  expect(s.polls()).toHaveLength(1);
  s.scheduler.replace([{ ...polled("flow"), name: "renamed" }]);
  await advance(0);
  expect(s.entries).toEqual([]);
  s.end(s.polls()[0], { items: [1] });
  await flush();
  expect(s.runs()).toHaveLength(1);
  expect(s.seen("run started")).toEqual([
    { level: "info", msg: "run started", workflow: "flow", name: "renamed", runId: "r2" },
  ]);
  s.end(s.runs()[0]);
  await advance(minute);
  expect(s.polls()).toHaveLength(2);
  expect(s.outcomes).toEqual(["items"]);
});
