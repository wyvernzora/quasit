import { expect, it, onTestFinished, vi } from "vitest";

import { momentNow, refuseOver, runClock } from "../../../dist/durable/host/clock.js";
import { fakeClock } from "../../support/durable/clock.js";

const claimedAt = 1_000_000;
const time = { claimedAt, capAt: claimedAt + 100_000 };

/** A system clock at this moment and, beside it, a monotonic one, which alone moves the timers. */
function clocks(now: number) {
  const wall = fakeClock();
  const monotonic = fakeClock();
  wall.set(now);
  monotonic.set(100.000003);
  const delays: number[] = [];
  // As Node does with a delay that its timers cannot hold.
  const after = (ms: number, work: () => void) => {
    delays.push(ms);
    return monotonic.after(ms > 2 ** 31 - 1 ? 1 : ms, work);
  };
  return { delays, wall, monotonic, source: { now: () => wall.now(), monotonic: () => monotonic.now(), after } };
}

it.each([
  { shortest: "the root task's timeout", hostMs: 50_000, rootTaskMs: 20_000, duration: 20_000 },
  { shortest: "the host's timeout", hostMs: 20_000, rootTaskMs: 50_000, duration: 20_000 },
  { shortest: "the library's cap", hostMs: 200_000, rootTaskMs: Number.MAX_SAFE_INTEGER, duration: 100_000 },
])("a late attempt receives only the unused allowance of $shortest", ({ duration, ...timeouts }) => {
  const { monotonic, source } = clocks(claimedAt + 15_000);
  const clock = runClock(time, timeouts, source);
  expect(clock.remainingMs()).toBe(duration - 15_000);
  monotonic.advance(duration - 15_001);
  expect(clock.remainingMs()).toBe(1);
  monotonic.advance(1);
  expect(clock.remainingMs()).toBe(0);
  expect(clock.now()).toBe(claimedAt + duration);
  expect(clock.deadlineAt).toBe(claimedAt + duration);
  const remainingAt = (now: number) => runClock(time, timeouts, clocks(now).source).remainingMs();
  expect(remainingAt(claimedAt + duration - 1)).toBe(1);
  expect(remainingAt(claimedAt + duration)).toBe(0);
  expect(remainingAt(claimedAt + duration + 1)).toBe(0);
  // The system clock was set back since the claim.
  expect(remainingAt(claimedAt - 5_000)).toBe(duration);
});

it("a time of zero is over at once, which is told in a later turn", () => {
  const timeouts = { hostMs: 50_000, rootTaskMs: 50_000 };
  const { monotonic, source } = clocks(claimedAt);
  expect(runClock({ claimedAt, capAt: claimedAt }, timeouts, source).remainingMs()).toBe(0);
  expect(runClock(time, { ...timeouts, hostMs: 0 }, source).remainingMs()).toBe(0);
  const clock = runClock(time, { ...timeouts, rootTaskMs: 0 }, source);
  expect(clock.remainingMs()).toBe(0);
  const end = vi.fn();
  clock.onEnd(end);
  expect(end).not.toHaveBeenCalled();
  monotonic.advance(0);
  expect(end).toHaveBeenCalledOnce();
});

it.each(["claimedAt", "capAt", "hostMs", "rootTaskMs", "now"])("%s must be in whole milliseconds", name => {
  for (const wrong of [NaN, Infinity, -1, 0.5, 2 ** 53]) {
    const given = { ...time, hostMs: 50_000, rootTaskMs: 50_000, now: claimedAt, [name]: wrong };
    expect(() => runClock(given, given, clocks(given.now).source)).toThrow("not in whole milliseconds");
  }
});

it("fractions of the monotonic clock leave nothing at the exact end, which one timer tells", () => {
  const { delays, monotonic, source } = clocks(claimedAt);
  const end = vi.fn();
  const clock = runClock(time, { hostMs: 50_000, rootTaskMs: 30 }, source);
  clock.onEnd(end);
  monotonic.advance(29.5);
  expect(clock.remainingMs()).toBe(1);
  monotonic.advance(0.5);
  expect(monotonic.now()).toBe(130.000003);
  expect(clock.remainingMs()).toBe(0);
  expect(end).toHaveBeenCalledOnce();
  expect(delays).toEqual([30]);
});

it("what passes while the system clock is read is taken off the time", () => {
  const { monotonic, source } = clocks(claimedAt);
  const now = () => {
    monotonic.advance(5);
    return claimedAt;
  };
  expect(runClock(time, { hostMs: 50_000, rootTaskMs: 50_000 }, { ...source, now }).remainingMs()).toBe(49_995);
});

it.each([
  ["was set back before the attempt began", 1_000, 6_000, 0],
  ["was set back before the attempt began, by less", 9_000, 4_999, 1],
  ["is right", 11_000, 3_000, 1_000],
  ["is right, and the time was over before", 16_000, 0, 0],
])("what passes since the attempt began counts, with a system clock that %s", (_, now, ms, left) => {
  const { wall, monotonic, source } = clocks(now);
  const enteredAt = momentNow(source);
  wall.advance(10 ** 9);
  monotonic.advance(ms);
  const claimed = { claimedAt: 10_000, capAt: 110_000 };
  const clock = runClock(claimed, { hostMs: 50_000, rootTaskMs: 5_000 }, source, enteredAt);
  expect(clock.remainingMs()).toBe(left);
});

it.each([
  ["set back before the attempt began", 800, 1_000, 1_800, 800],
  ["right as the attempt began", 1_000, 1_200, 2_000, 800],
  ["further on, as at a later attempt", 1_700, 1_900, 2_000, 100],
])("the end of the time is when nothing of it is left, with a system clock %s", (_, entered, now, endsAt, left) => {
  const { monotonic, source } = clocks(entered);
  const enteredAt = momentNow(source);
  monotonic.advance(200);
  const claimed = { claimedAt: 1_000, capAt: 101_000 };
  const clock = runClock(claimed, { hostMs: 1_000, rootTaskMs: 5_000 }, source, enteredAt);
  expect([clock.now(), clock.endsAt, clock.deadlineAt]).toEqual([now, endsAt, 2_000]);
  expect(clock.remainingMs()).toBe(left);
  monotonic.advance(left - 1);
  expect([clock.now(), clock.remainingMs()]).toEqual([endsAt - 1, 1]);
  monotonic.advance(1);
  expect([clock.now(), clock.remainingMs()]).toEqual([endsAt, 0]);
});

it("a part of the time ends after its own length, or with the whole", () => {
  const { monotonic, source } = clocks(claimedAt);
  const clock = runClock(time, { hostMs: 50_000, rootTaskMs: 50_000 }, source);
  monotonic.advance(10_000);
  const part = clock.within(30_000);
  const end = vi.fn();
  part.onEnd(end);
  monotonic.advance(29_999);
  expect(part.remainingMs()).toBe(1);
  expect(clock.within(30_000).remainingMs()).toBe(10_001);
  expect(end).not.toHaveBeenCalled();
  monotonic.advance(1);
  expect(part.remainingMs()).toBe(0);
  expect(end).toHaveBeenCalledOnce();
  expect(() => {
    refuseOver(clock);
  }).not.toThrow();
  monotonic.advance(10_000);
  expect(() => {
    refuseOver(clock);
  }).toThrow(expect.objectContaining({ code: "timeout" }));
});

it("a part of the time loses nothing to what passes as it is made", () => {
  const { monotonic, source } = clocks(claimedAt);
  const clock = runClock(time, { hostMs: 50_000, rootTaskMs: 10 }, source);
  const readings = [0, 6];
  vi.spyOn(source, "monotonic").mockImplementation(() => {
    monotonic.advance(readings.shift() ?? 0);
    return monotonic.now();
  });
  expect(clock.within(30_000).remainingMs()).toBe(4);
  expect(clock.remainingMs()).toBe(4);
});

it("without a clock given, a change of the system clock moves nothing and what elapses counts", () => {
  vi.useFakeTimers({ now: claimedAt + 15_000 });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const end = vi.fn();
  const clock = runClock(time, { hostMs: 50_000, rootTaskMs: 20_000 });
  clock.onEnd(end);
  vi.setSystemTime(claimedAt + 10 ** 9);
  expect(clock.remainingMs()).toBe(5_000);
  vi.advanceTimersByTime(4_999);
  expect(clock.remainingMs()).toBe(1);
  expect(end).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(clock.remainingMs()).toBe(0);
  expect(end).toHaveBeenCalledOnce();
});

it.each([
  ["forward", 10 ** 9],
  ["back", -(10 ** 9)],
])("a system clock that jumps %s moves no end, however long the wait", (_, jump) => {
  const longMs = 2 ** 32;
  const { delays, wall, monotonic, source } = clocks(claimedAt);
  const end = vi.fn();
  const calledOff = vi.fn();
  const clock = runClock({ claimedAt, capAt: claimedAt + longMs }, { hostMs: longMs, rootTaskMs: longMs }, source);
  clock.onEnd(end);
  const callOff = clock.onEnd(calledOff);
  wall.advance(jump);
  expect(clock.remainingMs()).toBe(longMs);
  monotonic.advance(2 ** 31 - 1);
  callOff();
  monotonic.advance(2 ** 31 - 1);
  monotonic.advance(1);
  expect(clock.remainingMs()).toBe(1);
  expect(end).not.toHaveBeenCalled();
  monotonic.advance(1);
  expect(clock.remainingMs()).toBe(0);
  expect(end).toHaveBeenCalledOnce();
  expect(calledOff).not.toHaveBeenCalled();
  const longest = 2 ** 31 - 1;
  // Of the two waits, the second of which is called off after its second timer.
  expect(delays).toEqual([longest, longest, longest, longest, 2]);
});
