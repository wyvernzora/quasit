import { expect, test, vi } from "vitest";

import {
  inMemoryKeyValueStore,
  type KeyValueStore,
  QuasitError,
  type RunEvent,
  type RunStore,
  type TokenUsage,
} from "@quasit/core";

import { countedRuns } from "../../src/engine/token-counter.js";
import { tokensKeeper } from "../../src/engine/token-counts.js";

const hour = Date.parse("2026-12-27T09:00:00.000Z");

/** A run store that accepts everything, whose calls the test can read and change. */
function acceptingStore() {
  return {
    create: vi.fn<RunStore["create"]>(() => Promise.resolve()),
    append: vi.fn<RunStore["append"]>(() => Promise.resolve()),
    list: vi.fn<RunStore["list"]>(),
    read: vi.fn<RunStore["read"]>(() => Promise.resolve(undefined)),
    interruptUnfinished: vi.fn<RunStore["interruptUnfinished"]>(() => Promise.resolve([])),
  } satisfies RunStore;
}

/** The decorator over `store`, counting into a key-value store in memory, with what it counted and logged. */
function counting(store: RunStore = acceptingStore(), keyValues: KeyValueStore = inMemoryKeyValueStore()) {
  const log = vi.fn();
  const counted = countedRuns(store, tokensKeeper(keyValues), log);
  /** Every hour's entry, once every count handed on has ended. */
  const counts = async () => {
    await counted.drain();
    const entries = await keyValues.list("quasit/tokens", { limit: 1000 });
    return Object.fromEntries(entries.map(({ key, value }) => [key, value]));
  };
  return { ...counted, log, counts };
}

const usage = (totalTokens?: number): TokenUsage => ({
  complete: false,
  ...(totalTokens !== undefined && { totalTokens }),
});

function started(invocationId: string, name: string, at = hour, parentId?: string): RunEvent {
  return { type: "started", at, invocationId, position: 0, name, driver: "inference", ...(parentId && { parentId }) };
}

function finished(invocationId: string, at = hour, used?: TokenUsage, status: "succeeded" | "failed" = "succeeded") {
  return { type: "finished", at, invocationId, status, ...(used && { usage: used }) } satisfies RunEvent;
}

test("passes every call through with its arguments, its result and its rejection unchanged", async () => {
  const store = acceptingStore();
  const { store: counted } = counting(store);
  const header = { runId: "r", task: "t", startedAt: 1 };
  await counted.create(header);
  expect(store.create).toHaveBeenCalledWith(header);
  const event = started("a", "t");
  await counted.append("r", event);
  expect(store.append).toHaveBeenCalledWith("r", event);
  const listing = (async function* () {
    yield await Promise.resolve({ ...header, status: "running" as const });
  })();
  store.list.mockReturnValue(listing);
  expect(counted.list()).toBe(listing);
  const trace = { ...header, status: "running" as const, events: [] };
  store.read.mockResolvedValue(trace);
  expect(await counted.read("r")).toBe(trace);
  expect(store.read).toHaveBeenCalledWith("r");
  const marked = [{ ...header, status: "interrupted" as const }];
  store.interruptUnfinished.mockResolvedValue(marked);
  expect(await counted.interruptUnfinished()).toBe(marked);
  const refusal = new QuasitError("unavailable", "planted");
  for (const method of ["create", "append", "read", "interruptUnfinished"] as const) {
    store[method].mockRejectedValueOnce(refusal);
  }
  await expect(counted.create(header)).rejects.toBe(refusal);
  await expect(counted.append("r", event)).rejects.toBe(refusal);
  await expect(counted.read("r")).rejects.toBe(refusal);
  await expect(counted.interruptUnfinished()).rejects.toBe(refusal);
  const thrown = new Error("planted-sync");
  store.append.mockImplementationOnce(() => {
    throw thrown;
  });
  expect(() => counted.append("r", event)).toThrow(thrown);
});

test("counts a finished call's total tokens under its started name in the hour of the event", async () => {
  const { store, counts } = counting();
  await store.append("r", started("a", "support/classify"));
  await store.append("r", finished("a", hour + 30 * 60_000, usage(1234)));
  expect(await counts()).toEqual({ "2026-12-27T09:00:00.000Z": { "support/classify": 1234 } });
});

test("keys the hour in UTC whatever the machine's time zone", async () => {
  // Nepal is 5:45 ahead of UTC, so neither an hour floored in local time nor local fields read as UTC give this key.
  vi.stubEnv("TZ", "Asia/Kathmandu");
  try {
    expect(new Date(hour).getMinutes()).toBe(45);
    const { store, counts } = counting();
    await store.append("r", started("a", "task"));
    await store.append("r", finished("a", hour + 50 * 60_000, usage(2)));
    expect(await counts()).toEqual({ "2026-12-27T09:00:00.000Z": { task: 2 } });
  } finally {
    vi.unstubAllEnvs();
  }
});

test("keeps two tasks in one hour apart and splits one task at the hour's boundary", async () => {
  const { store, counts } = counting();
  await store.append("r", started("root", "parent"));
  for (const [id, name, at, tokens] of [
    ["a", "one", hour + 59 * 60_000 + 59_999, 10],
    ["b", "two", hour + 1_000, 20],
    ["c", "one", hour + 3_600_000, 5],
    ["d", "one", hour + 10, 1],
  ] as const) {
    await store.append("r", started(id, name, hour, "root"));
    await store.append("r", finished(id, at, usage(tokens)));
  }
  expect(await counts()).toEqual({
    "2026-12-27T09:00:00.000Z": { one: 11, two: 20 },
    "2026-12-27T10:00:00.000Z": { one: 5 },
  });
});

test("counts nothing without totalTokens, for zero, for a finish without a start, and counts a failed call", async () => {
  const { store, counts } = counting();
  await store.append("r", started("root", "parent"));
  await store.append("r", started("a", "none", hour, "root"));
  await store.append("r", finished("a", hour, usage()));
  await store.append("r", started("b", "zero", hour, "root"));
  await store.append("r", finished("b", hour, usage(0)));
  await store.append("r", started("c", "quiet", hour, "root"));
  await store.append("r", finished("c", hour));
  await store.append("r", finished("unseen", hour, usage(7)));
  await store.append("r", started("d", "failed", hour, "root"));
  await store.append("r", finished("d", hour, usage(3), "failed"));
  expect(await counts()).toEqual({ "2026-12-27T09:00:00.000Z": { failed: 3 } });
});

test("counts only a whole number of tokens that fits a safe integer", async () => {
  const { store, counts } = counting();
  await store.append("r", started("root", "parent"));
  for (const [id, tokens] of Object.entries({ a: Infinity, b: 1.5, c: 2 ** 53, d: 4 })) {
    await store.append("r", started(id, "task", hour, "root"));
    await store.append("r", finished(id, hour, usage(tokens)));
  }
  expect(await counts()).toEqual({ "2026-12-27T09:00:00.000Z": { task: 4 } });
});

test("forgets a run's names when its root finishes, over 1,000 runs", async () => {
  const { store, counts } = counting();
  for (let run = 0; run < 1000; run++) {
    const runId = `run-${String(run)}`;
    await store.append(runId, started("root", "parent"));
    await store.append(runId, started("early", "early", hour, "root"));
    await store.append(runId, started("late", "late", hour, "root"));
    await store.append(runId, finished("early", hour, usage(1)));
    await store.append(runId, finished("root", hour));
    // A child that finishes after its root is no longer known.
    await store.append(runId, finished("late", hour, usage(1)));
  }
  expect(await counts()).toEqual({ "2026-12-27T09:00:00.000Z": { early: 1000 } });
});

test("counts nothing of an append the store rejects, and forgets the run's names", async () => {
  const runs = acceptingStore();
  const { store, counts } = counting(runs);
  await store.append("r", started("a", "rejected"));
  runs.append.mockRejectedValueOnce(new Error("planted"));
  await expect(store.append("r", finished("a", hour, usage(5)))).rejects.toThrow("planted");
  await store.append("s", started("b", "forgotten"));
  runs.append.mockRejectedValueOnce(new Error("planted"));
  await expect(store.append("s", { type: "retry", at: hour, invocationId: "b", reason: "provider" })).rejects.toThrow();
  await store.append("s", finished("b", hour, usage(5)));
  expect(await counts()).toEqual({});
});

test("never fails or holds an append for a count, and logs each count that fails once", async () => {
  const keyValues = inMemoryKeyValueStore();
  const held = Promise.withResolvers<undefined>();
  vi.spyOn(keyValues, "get").mockReturnValueOnce(held.promise.then(() => undefined));
  vi.spyOn(keyValues, "set").mockRejectedValueOnce(new QuasitError("unavailable", "planted-secret"));
  const { store, log, drain } = counting(acceptingStore(), keyValues);
  await store.append("r", started("a", "slow"));
  // The count's read never answers until released, and the append has already resolved.
  await store.append("r", finished("a", hour, usage(5)));
  let drained = false;
  void drain().then(() => (drained = true));
  await new Promise(resolve => setImmediate(resolve));
  expect(drained).toBe(false);
  held.resolve(undefined);
  await drain();
  expect(log.mock.calls).toEqual([[{ level: "error", msg: "tokens not counted", reason: "unavailable" }]]);
  expect(JSON.stringify(log.mock.calls)).not.toContain("planted-secret");
});

test("counts two calls that finish at once", async () => {
  const { store, counts } = counting();
  await store.append("r", started("root", "parent"));
  await store.append("r", started("a", "same", hour, "root"));
  await store.append("r", started("b", "same", hour, "root"));
  await Promise.all([
    store.append("r", finished("a", hour, usage(2))),
    store.append("r", finished("b", hour, usage(3))),
  ]);
  expect(await counts()).toEqual({ "2026-12-27T09:00:00.000Z": { same: 5 } });
});

test("counts __proto__ and constructor like any other task name", async () => {
  const { store, counts } = counting();
  for (const [id, name] of [
    ["a", "__proto__"],
    ["b", "constructor"],
    ["c", "__proto__"],
  ] as const) {
    await store.append("r", started(id, name));
    await store.append("r", finished(id, hour, usage(4)));
  }
  const entry = (await counts())["2026-12-27T09:00:00.000Z"] as Record<string, number>;
  expect(Object.entries(entry)).toEqual([
    ["__proto__", 8],
    ["constructor", 4],
  ]);
});

test("writes each hour with an expiry of 40 days", async () => {
  const keyValues = inMemoryKeyValueStore();
  const set = vi.spyOn(keyValues, "set");
  const { store, counts } = counting(acceptingStore(), keyValues);
  await store.append("r", started("a", "kept"));
  await store.append("r", finished("a", hour, usage(1)));
  await counts();
  expect(set.mock.calls).toEqual([["quasit/tokens", "2026-12-27T09:00:00.000Z", { kept: 1 }, 40 * 24 * 60 * 60]]);
});
