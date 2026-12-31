import { getEventListeners } from "node:events";

import { beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { limited } from "../../../dist/durable/cancellation/limit.js";
import { unlessAborted } from "../../../dist/durable/cancellation/gate.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
});

/** Work under way within a limit of a second, and what it keeps of a signal that outlives it. */
function underWay() {
  const stop = new AbortController();
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const ended = limited({ stopping: stop.signal, limitMs: 1_000 }, signal => unlessAborted(signal, promise));
  const kept = () => ({ listeners: getEventListeners(stop.signal, "abort").length, timers: vi.getTimerCount() });
  // Otherwise there is nothing whose removal could be seen.
  expect(kept()).toEqual({ listeners: 1, timers: 1 });
  return { stop, resolve, reject, ended, kept };
}

const nothing = { listeners: 0, timers: 0 };

it("work that ends well keeps no timer and no listener", async () => {
  const { resolve, ended, kept } = underWay();
  resolve("done");
  expect(await ended).toBe("done");
  expect(kept()).toEqual(nothing);
});

it("work that fails keeps no timer and no listener", async () => {
  const { reject, ended, kept } = underWay();
  reject(new Error("failed"));
  await expect(ended).rejects.toThrow("failed");
  expect(kept()).toEqual(nothing);
});

it("work that runs out of time is aborted then, and keeps no timer and no listener", async () => {
  const { ended, kept } = underWay();
  const refused = expect(ended).rejects.toMatchObject({ name: "AbortError" });
  vi.advanceTimersByTime(999);
  expect(kept()).toEqual({ listeners: 1, timers: 1 });
  vi.advanceTimersByTime(1);
  await refused;
  expect(kept()).toEqual(nothing);
});

it("a stop aborts the work under way, which keeps no timer and no listener, and lets no more begin", async () => {
  const { stop, ended, kept } = underWay();
  stop.abort();
  await expect(ended).rejects.toMatchObject({ name: "AbortError" });
  expect(kept()).toEqual(nothing);
  const work = vi.fn(() => Promise.resolve());
  await expect(limited({ stopping: stop.signal, limitMs: 1_000 }, work)).rejects.toMatchObject({ name: "AbortError" });
  expect(work).not.toHaveBeenCalled();
  expect(kept()).toEqual(nothing);
});
