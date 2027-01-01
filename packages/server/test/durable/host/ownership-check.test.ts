import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";

import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { runClock } from "../../../dist/durable/host/clock.js";
import { checkInTime } from "../../../dist/durable/host/ownership.js";
import { fakeClock } from "../../support/durable/clock.ts";

const timeOver = expect.objectContaining({ code: "timeout" }) as unknown;
const failure = new Error("the owner could not be read");
let time: ReturnType<typeof fakeClock>;
let closing: AbortController;

beforeEach(() => {
  time = fakeClock();
  closing = new AbortController();
});

afterEach(() => {
  // However a check ends, it leaves nothing behind that waits.
  expect(time.armed()).toBe(0);
  expect(getEventListeners(closing.signal, "abort")).toEqual([]);
});

/** A check in a run with 8 seconds left, over a query that the test answers. */
function checking() {
  const query = Promise.withResolvers<undefined>();
  const ask = vi.fn(async (ended: AbortSignal) => {
    expect(ended.aborted).toBe(false);
    await query.promise;
  });
  const limits = { hostMs: 8_000, rootTaskMs: 8_000 };
  const clock = runClock({ claimedAt: 0, capAt: 8_000 }, limits, { ...time, monotonic: () => time.now() });
  const settled = vi.fn();
  const check = () => {
    checkInTime(ask, { clock, signal: closing.signal }).then(settled, settled);
  };
  return { query, ask, settled, check };
}

it("a check is waited for until the run's time is over, and what is said later changes nothing", async () => {
  for (const say of ["resolve", "reject"] as const) {
    time = fakeClock();
    const { query, ask, settled, check } = checking();
    check();
    time.advance(7_999);
    await setImmediate();
    expect(settled).not.toHaveBeenCalled();
    time.advance(1);
    await setImmediate();
    expect(settled.mock.calls).toEqual([[timeOver]]);
    // It is to ask nothing more.
    expect(ask.mock.calls[0]?.[0].aborted).toBe(true);
    // One that nobody hears would end the process.
    query[say](failure as never);
    await setImmediate();
    expect(settled).toHaveBeenCalledOnce();
    expect(ask).toHaveBeenCalledOnce();
  }
});

const conflict = new LibraryError.DBOSWorkflowConflictError("one");
const cancellation = new LibraryError.DBOSWorkflowCancelledError("one");

it.each([
  ["an answer in time is one", 7_999, undefined, undefined],
  ["an answer at the end is late", 8_000, undefined, timeOver],
  ["a failure in time is that", 7_999, failure, failure],
  ["a failure at the end is late", 8_000, failure, timeOver],
  ["a loss is told whenever it comes", 8_000, conflict, conflict],
  ["a cancellation is told whenever it comes", 8_000, cancellation, cancellation],
])("%s, though the process is too busy for the timer", async (_, now, said, end) => {
  const { query, ask, settled, check } = checking();
  check();
  // Unlike an advance, this calls nothing that has come due.
  time.set(now);
  if (said) {
    query.reject(said);
  } else {
    query.resolve(undefined);
  }
  await setImmediate();
  expect(settled.mock.calls).toEqual([[end]]);
  expect(ask).toHaveBeenCalledOnce();
});

it("a close ends the wait, and once the runs close or the time is over nothing is asked", async () => {
  const { ask, settled, check } = checking();
  check();
  closing.abort();
  await setImmediate();
  expect(settled.mock.calls).toEqual([[expect.any(Error)]]);
  check();
  await setImmediate();
  expect(settled).toHaveBeenCalledTimes(2);
  closing = new AbortController();
  time.set(8_000);
  check();
  await setImmediate();
  expect(settled).toHaveBeenLastCalledWith(timeOver);
  expect(ask).toHaveBeenCalledOnce();
});
