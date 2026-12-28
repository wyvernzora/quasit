import { expect, test } from "vitest";

import { runSpan, timingBar, timingText } from "../../src/trace/timing.js";
import type { Call } from "../../src/trace/call-tree.js";

const call = (startedAt: number, extra: Partial<Call> = {}): Call => ({
  ...{ id: "c", name: "t", driver: "http", task: false, status: "succeeded", startedAt },
  ...{ messages: [], retries: [], children: [] },
  ...extra,
});

test("a call's timing says when it started into the run and how long it took, or so far", () => {
  const root = call(1000, { durationMs: 10_000 });
  expect(timingText(call(3500, { durationMs: 7300 }), root, 0)).toBe("Started 2.5 s into the run, took 7.3 s.");
  expect(timingText(call(1500, { status: "running" }), root, 2500)).toBe("Started 500 ms into the run, took 1.0 s.");
  expect(timingText(call(1500, { status: "unfinished" }), root, 0)).toBe(
    "Started 500 ms into the run and did not finish.",
  );
});

test("a call's bar sits where it ran in the run, at least 1% wide", () => {
  const root = call(1000, { durationMs: 10_000 });
  const span = runSpan([root, call(3500, { durationMs: 5000 })], root, 0);
  expect(span).toBe(10_000);
  expect(timingBar(call(3500, { durationMs: 5000 }), root, 0, span)).toEqual({ left: 25, width: 50 });
  expect(timingBar(call(1000, { durationMs: 2 }), root, 0, span)).toEqual({ left: 0, width: 1 });
});

test("an interrupted run spans to the latest end among its calls, and every bar stays inside the track", () => {
  const root = call(1000, { status: "unfinished" });
  const calls = [
    root,
    call(1010, { durationMs: 30 }),
    call(1050, { durationMs: 50 }),
    call(1090, { status: "unfinished" }),
  ];
  const span = runSpan(calls, root, 999_999);
  expect(span).toBe(100);
  expect(calls.map(each => timingBar(each, root, 999_999, span))).toEqual([
    { left: 0, width: 1 },
    { left: 10, width: 30 },
    { left: 50, width: 50 },
    { left: 90, width: 1 },
  ]);
  // A run still running spans to now; a bar that would run past the track's end is cut at it.
  const running = call(1000, { status: "running" });
  expect(runSpan([running], running, 2000)).toBe(1000);
  expect(timingBar(call(1900, { durationMs: 500 }), running, 2000, 1000)).toEqual({ left: 90, width: 10 });
  expect(timingBar(call(5000, { durationMs: 5 }), running, 2000, 1000)).toEqual({ left: 99, width: 1 });
});

test("a run of 200,000 calls spans to its latest end", () => {
  const root = call(0, { durationMs: 10 });
  const calls = [root, ...Array.from({ length: 200_000 }, (_, index) => call(index, { durationMs: 5 }))];
  expect(runSpan(calls, root, 0)).toBe(200_004);
});
