import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { RunSummary } from "../../src/api/client.js";
import { attentionStore, seenKey, unseen } from "../../src/notifications/store.js";

const midnight = new Date(2026, 11, 27).getTime();
const run = (startedAt: number): RunSummary => ({
  runId: "r" + String(startedAt),
  task: "helpdesk/triage",
  startedAt,
  status: "failed",
  origin: "trigger",
});

const attentionMs = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A store over a fake clock and storage, whose reads answer `answers` in turn, `undefined` for a failed read. */
function store(
  answers: (RunSummary[] | undefined)[],
  kept: string | null = null,
  visible = { now: true },
  items = new Map<string, string>(kept === null ? [] : [[seenKey, kept]]),
) {
  const load = vi.fn(() => {
    const runs = answers.shift();
    return runs ? Promise.resolve({ runs }) : Promise.reject(new Error("offline"));
  });
  const it = attentionStore({
    load,
    now: Date.now,
    visible: () => visible.now,
    storage: { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) },
  });
  return { it, load, items };
}

test("the failed runs are read at once and then every minute while the page is visible", async () => {
  vi.setSystemTime(midnight + 3_600_000);
  const visible = { now: true };
  const { it, load } = store([[], [], [], []], null, visible);
  const stop = it.start();
  expect(load).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(attentionMs - 1);
  expect(load).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(load).toHaveBeenCalledTimes(2);
  visible.now = false;
  await vi.advanceTimersByTimeAsync(3 * attentionMs);
  expect(load).toHaveBeenCalledTimes(2);
  visible.now = true;
  await vi.advanceTimersByTimeAsync(attentionMs);
  expect(load).toHaveBeenCalledTimes(3);
  stop();
  await vi.advanceTimersByTimeAsync(3 * attentionMs);
  expect(load).toHaveBeenCalledTimes(3);
});

test("opening the screen reads at once, but not while a read is in flight", async () => {
  vi.setSystemTime(midnight + 3_600_000);
  const { it, load } = store([[run(midnight + 10)], [run(midnight + 20), run(midnight + 10)]]);
  it.read();
  it.read();
  expect(load).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(unseen(it.snapshot())).toEqual([run(midnight + 10)]);
  it.read();
  expect(load).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(unseen(it.snapshot())).toHaveLength(2);
});

test("the day's start is worked out at each read, so a run of yesterday stops counting after midnight", async () => {
  vi.setSystemTime(midnight - 30_000);
  const evening = run(midnight - 600_000);
  const { it } = store([[evening], [evening]]);
  it.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(unseen(it.snapshot())).toEqual([evening]);
  await vi.advanceTimersByTimeAsync(attentionMs);
  expect(unseen(it.snapshot())).toEqual([]);
});

test("a read that fails keeps the count it had, says why, and the next turn reads again", async () => {
  vi.setSystemTime(midnight + 3_600_000);
  const { it, load } = store([[run(midnight + 10)], undefined, [run(midnight + 30), run(midnight + 10)]]);
  const changes = vi.fn();
  it.subscribe(changes);
  it.start();
  await vi.advanceTimersByTimeAsync(attentionMs);
  expect(load).toHaveBeenCalledTimes(2);
  expect(it.snapshot().error).toBe("offline");
  expect(unseen(it.snapshot())).toEqual([run(midnight + 10)]);
  await vi.advanceTimersByTimeAsync(attentionMs);
  expect(it.snapshot().error).toBeUndefined();
  expect(unseen(it.snapshot())).toHaveLength(2);
  expect(changes).toHaveBeenCalledTimes(3);
});

test("marking as seen keeps the newest start, lowers the count, and is read back after a reload", async () => {
  vi.setSystemTime(midnight + 3_600_000);
  const { it, items } = store([[run(midnight + 20), run(midnight + 10)]]);
  it.read();
  await vi.advanceTimersByTimeAsync(0);
  expect(it.markSeen()).toBe(2);
  expect(unseen(it.snapshot())).toEqual([]);
  expect(items.get(seenKey)).toBe(String(midnight + 20));
  expect(it.markSeen()).toBe(0);
  const again = store([[run(midnight + 30), run(midnight + 20)]], items.get(seenKey) ?? null).it;
  again.read();
  await vi.advanceTimersByTimeAsync(0);
  expect(unseen(again.snapshot())).toEqual([run(midnight + 30)]);
});

test("marking in a page that read fewer runs does not bring back what another page marked", async () => {
  vi.setSystemTime(midnight + 3_600_000);
  const older = store([[run(midnight + 10)]]);
  const newer = store([[run(midnight + 20), run(midnight + 10)]], null, { now: true }, older.items);
  older.it.read();
  newer.it.read();
  await vi.advanceTimersByTimeAsync(0);
  expect(newer.it.markSeen()).toBe(2);
  expect(older.it.markSeen()).toBe(1);
  expect(older.items.get(seenKey)).toBe(String(midnight + 20));
  const reloaded = store([[run(midnight + 20), run(midnight + 10)]], null, { now: true }, older.items).it;
  reloaded.read();
  await vi.advanceTimersByTimeAsync(0);
  expect(unseen(reloaded.snapshot())).toEqual([]);
});

test("a kept value that is not a time counts as nothing kept", async () => {
  vi.setSystemTime(midnight + 3_600_000);
  for (const kept of ["not json", '"12"', "null", "{}", "[1]", "1e400"]) {
    const { it } = store([[run(midnight + 10)]], kept);
    expect(it.snapshot().seen).toBeUndefined();
    it.read();
    await vi.advanceTimersByTimeAsync(0);
    expect(unseen(it.snapshot())).toEqual([run(midnight + 10)]);
  }
});
