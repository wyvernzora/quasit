import { setImmediate } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import { closeOnce, endWork, type Waiting, workUnderWay } from "../../dist/durable/closing.js";
import { longGraceMs, promptly } from "../support/durable/closing.ts";

/** A close of work that is under way until the test ends it. */
function closing(begin: () => void = () => undefined) {
  const underWay = workUnderWay();
  const end = underWay.begin();
  const tearDown = vi.fn(() => Promise.resolve());
  const release = vi.fn();
  const stop = vi.fn(({ end }: Waiting) => {
    begin();
    return endWork({ underWay, end, tearDown, release });
  });
  return { end, tearDown, release, stop, ...closeOnce(stop) };
}

const abandoned = { status: "abandoned", count: 1 };

it.each([
  { later: "shorter", graces: [longGraceMs, 500], isAtOnce: false },
  { later: "none", graces: [longGraceMs, 0], isAtOnce: true },
  { later: "no number", graces: [longGraceMs, NaN], isAtOnce: true },
  { later: "longer", graces: [500, longGraceMs], isAtOnce: false },
] as const)("the shorter grace ends the wait of both closes when the later one is $later", async given => {
  const { tearDown, stop, close } = closing();
  const [firstMs, laterMs] = given.graces;
  const first = close(firstMs);
  await setImmediate();
  expect(tearDown).not.toHaveBeenCalled();
  expect(close(laterMs)).toBe(first);
  await setImmediate();
  expect(tearDown).toHaveBeenCalledTimes(given.isAtOnce ? 1 : 0);
  expect(await promptly(first)).toEqual(abandoned);
  expect(close(0)).toBe(first);
  expect(stop).toHaveBeenCalledOnce();
  expect(tearDown).toHaveBeenCalledOnce();
});

/**
 * The timers set from now on, each by its wait, and those cleared, with a clock that only the test moves. Not the one of
 * the timers, which the library's would run by too.
 */
function timers() {
  const set = vi.spyOn(globalThis, "setTimeout");
  const cleared = vi.spyOn(globalThis, "clearTimeout");
  let now = performance.now();
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  onTestFinished(() => {
    set.mockRestore();
    cleared.mockRestore();
    clock.mockRestore();
  });
  const setFor = (waitMs: number): unknown =>
    set.mock.results[set.mock.calls.findIndex(call => Math.round(Number(call[1])) === waitMs)]?.value;
  const pass = (ms: number) => {
    now += ms;
  };
  return { setFor, cleared, pass };
}

it.each([
  { graceMs: longGraceMs, beginsIn: 0, cutoffMs: longGraceMs - 2_000, endMs: longGraceMs },
  { graceMs: 1_000, beginsIn: 0, cutoffMs: 500, endMs: 1_000 },
  { graceMs: 1_000, beginsIn: 300, cutoffMs: 200, endMs: 700 },
])("a close with $graceMs ms, $beginsIn of them for its beginning, cuts off after $cutoffMs more", async given => {
  const { setFor, cleared, pass } = timers();
  const { end, close } = closing(() => {
    pass(given.beginsIn);
  });
  const closed = close(given.graceMs);
  const set = [setFor(given.cutoffMs), setFor(given.endMs)];
  expect(set).toEqual([expect.anything(), expect.anything()]);
  end();
  await closed;
  // Either would keep the process alive for the rest of the grace.
  expect(cleared.mock.calls.flat()).toEqual(expect.arrayContaining(set));
});

it("a later grace that is shorter and ends after the first one changes nothing", async () => {
  const { setFor, cleared, pass } = timers();
  const { close } = closing();
  const closed = close(longGraceMs);
  pass(50);
  void close(longGraceMs - 10);
  expect(setFor(longGraceMs - 10)).toBeUndefined();
  expect(cleared).not.toHaveBeenCalledWith(setFor(longGraceMs));
  void close(0);
  await closed;
});

it("a close asked for as the first one begins is that one", async () => {
  let again: unknown;
  const refused = vi.fn();
  const stop = vi.fn(async ({ end }: Waiting) => {
    // Only once, or a close that is not yet known would go on without an end.
    again ??= stop.mock.calls.length === 1 && runs.close(0);
    try {
      runs.refuseClosed();
    } catch (error) {
      refused(String(error));
    }
    await end;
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
