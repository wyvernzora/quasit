import { setImmediate, setTimeout as sleep } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import { closeOnce, endWork, workUnderWay } from "../../dist/durable/closing.js";
import { longGraceMs, promptly } from "../support/durable/closing.ts";

/** A close of work that is under way until the test ends it. */
function closing() {
  const underWay = workUnderWay();
  const end = underWay.begin();
  const tearDown = vi.fn(() => Promise.resolve());
  const release = vi.fn();
  const stop = vi.fn((cutoff: Promise<void>) => endWork({ underWay, cutoff, tearDown, release }));
  return { end, tearDown, release, stop, ...closeOnce(stop) };
}

const abandoned = { status: "abandoned", count: 1 };

it.each([
  ["shorter", 20],
  ["none", 0],
  ["no number", NaN],
])("a later grace that is %s ends the wait of the first close, whose answer it gets", async (_, graceMs) => {
  const { tearDown, stop, close } = closing();
  const first = close(longGraceMs);
  await setImmediate();
  expect(tearDown).not.toHaveBeenCalled();
  expect(close(graceMs)).toBe(first);
  expect(await promptly(first)).toEqual(abandoned);
  expect(close(0)).toBe(first);
  expect(stop).toHaveBeenCalledOnce();
  expect(tearDown).toHaveBeenCalledOnce();
});

/**
 * The timers set from now on, each by its wait, and those cleared. Not a clock of the test's, which the library's timers
 * would run by too.
 */
function timers() {
  const set = vi.spyOn(globalThis, "setTimeout");
  const cleared = vi.spyOn(globalThis, "clearTimeout");
  onTestFinished(() => {
    set.mockRestore();
    cleared.mockRestore();
  });
  const setFor = (waitMs: number): unknown =>
    set.mock.results[set.mock.calls.findIndex(call => call[1] === waitMs)]?.value;
  return { setFor, cleared };
}

it("a later grace that is shorter still waits until it ends", async () => {
  const { tearDown, close } = closing();
  const closed = close(longGraceMs);
  void close(500);
  await setImmediate();
  expect(tearDown).not.toHaveBeenCalled();
  expect(await promptly(closed)).toEqual(abandoned);
});

it("a close that has ended leaves no timer, which would keep the process alive for the rest of its grace", async () => {
  const { setFor, cleared } = timers();
  const { end, close } = closing();
  const closed = close(longGraceMs);
  end();
  await closed;
  expect(cleared).toHaveBeenCalledWith(setFor(longGraceMs));
});

it("a later grace that is shorter and ends after the first one changes nothing", async () => {
  const { setFor, cleared } = timers();
  const { close } = closing();
  const closed = close(longGraceMs);
  await sleep(50);
  void close(longGraceMs - 10);
  expect(setFor(longGraceMs - 10)).toBeUndefined();
  expect(cleared).not.toHaveBeenCalledWith(setFor(longGraceMs));
  void close(0);
  await closed;
});

it("a later grace that ends after the first one changes nothing", async () => {
  const { close } = closing();
  const first = close(20);
  expect(close(longGraceMs)).toBe(first);
  expect(await promptly(first)).toEqual(abandoned);
});

it("a close asked for as the first one begins is that one", async () => {
  let again: unknown;
  const refused = vi.fn();
  const stop = vi.fn(async (cutoff: Promise<void>) => {
    // Only once, or a close that is not yet known would go on without an end.
    again ??= stop.mock.calls.length === 1 && runs.close(0);
    try {
      runs.refuseClosed();
    } catch (error) {
      refused(String(error));
    }
    await cutoff;
    return { status: "stopped" as const };
  });
  const runs = closeOnce(stop);
  const first = runs.close(longGraceMs);
  await promptly(first);
  expect(again).toBe(first);
  expect(stop).toHaveBeenCalledOnce();
  expect(refused.mock.calls).toEqual([["Error: The durable runs are closed"]]);
});

it("work that ends while all is torn down was abandoned, and frees the process only after that", async () => {
  const { end, tearDown, release, close } = closing();
  const down = Promise.withResolvers<undefined>();
  tearDown.mockReturnValueOnce(down.promise.then(() => undefined));
  const closed = close(0);
  await setImmediate();
  end();
  await setImmediate();
  expect(release).not.toHaveBeenCalled();
  down.resolve(undefined);
  expect(await closed).toEqual(abandoned);
  expect(release).toHaveBeenCalledOnce();
});

it("a close that cannot tear down fails with why, and never frees the process", async () => {
  const { end, tearDown, release, close } = closing();
  tearDown.mockRejectedValueOnce(new Error("It stays up"));
  end();
  await expect(close(longGraceMs)).rejects.toThrow("It stays up");
  await setImmediate();
  expect(release).not.toHaveBeenCalled();
});
