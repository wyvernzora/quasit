import { expect, it, vi } from "vitest";

import { codes } from "@quasit/core";

import { Deadline } from "../../dist/budget/deadline.js";
import { issuedAt } from "../support/journal.js";
import { runTime } from "../support/run-time.js";

/** Saved steps that a test goes through, by a clock that only it moves. */
function history(steps: number) {
  const time = runTime(Infinity);
  let left = steps;
  const { promise: caughtUp, resolve } = Promise.withResolvers<undefined>();
  const saved = {
    caughtUp,
    get unmatched() {
      return left;
    },
  };
  return {
    ...time,
    counting: { clock: time.clock, history: saved },
    match() {
      if (--left === 0) {
        resolve(undefined);
      }
    },
  };
}

const timeout: unknown = expect.objectContaining({ code: codes.timeout });
const { signal: never } = new AbortController();

it("a deadline goes through its history whatever the time, and ends at the end it was given once that is over", async () => {
  const run = history(2);
  const parent = new Deadline(1000, never, { ...run.counting, endsAt: issuedAt + 500, beginsLater: true });
  run.block(5000);
  expect(parent.remaining()).toBe(1000);
  parent.restore(issuedAt + 300);
  const child = new Deadline(100, parent, { ...run.counting, beginsLater: true });
  run.match();
  parent.check();
  child.check();
  expect(child.signal.aborted).toBe(false);
  run.match();
  // Before any timer or promise could tell.
  expect(() => {
    child.check();
  }).toThrow(timeout);
  expect(parent.remaining()).toBe(0);
  await Promise.resolve();
  expect(parent.signal.aborted).toBe(true);
});

it.each([
  ["the end it was given", 300, 1000, 300],
  ["its own timeout, however far the clock was set back", 900_000, 1000, 1000],
  ["the end of what is above", 900_000, 5000, 2000],
])("a deadline that is restored is stopped at %s", async (_, endsAt, timeoutMs, end) => {
  const run = history(1);
  const parent = new Deadline(9000, never, { ...run.counting, endsAt: issuedAt + 2000 });
  const child = new Deadline(timeoutMs, parent, { ...run.counting, beginsLater: true });
  child.restore(issuedAt + endsAt);
  run.match();
  await run.pass(100);
  // As once the driver was opened, which gives it no new time.
  child.restart();
  expect(child.remaining()).toBe(end - 100);
  await run.pass(end - 110);
  expect(child.signal.aborted).toBe(false);
  await run.pass(10);
  expect(child.signal.aborted).toBe(true);
});

it("a deadline in its history stops what goes on for its whole timeout without getting further", async () => {
  const run = history(3);
  const deadline = new Deadline(100, never, { ...run.counting, beginsLater: true });
  await run.pass(500);
  expect(deadline.signal.aborted).toBe(false);
  deadline.restore(0);
  for (let step = 0; step < 2; step++) {
    await run.pass(90);
    run.match();
  }
  await run.pass(90);
  expect(deadline.signal.aborted).toBe(false);
  await run.pass(110);
  expect(deadline.signal.aborted).toBe(true);
});

it.each([
  ["one timeout after the start when nothing is matched", [], 100],
  ["two after it when a step is matched early in the first", [10], 200],
])("a deadline in its history is stopped %s", async (_, matchedAt, end) => {
  const run = history(3);
  const deadline = new Deadline(100, never, run.counting);
  for (const at of matchedAt) {
    await vi.advanceTimersByTimeAsync(at);
    run.match();
  }
  await vi.advanceTimersByTimeAsync(end - 1 - run.passed());
  expect(deadline.signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(deadline.signal.aborted).toBe(true);
});

it("a deadline whose work has ended arms no timer once its history is over", async () => {
  const run = history(1);
  const deadline = new Deadline(100, never, run.counting);
  await deadline.observe(Promise.resolve({}));
  run.match();
  await Promise.resolve();
  expect(vi.getTimerCount()).toBe(0);
});
