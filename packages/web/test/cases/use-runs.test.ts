import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { fakeDrafts, settle } from "../support/fake-drafts.js";
import { fakeRuns } from "../support/fake-runs.js";
import { savedCase } from "../support/saved-cases.js";

let runs: ReturnType<typeof fakeRuns>;

/** The runner of a view on a page loaded afresh, and what it told the view. */
async function view() {
  vi.resetModules();
  const { caseRunner } = await import("../../src/cases/use-runs.js");
  const { runOne } = await import("../../src/cases/results.js");
  const running: boolean[] = [];
  return { ...caseRunner(on => running.push(on)), running, said: vi.fn(), runOne };
}

beforeEach(() => {
  vi.useFakeTimers();
  fakeDrafts();
  runs = fakeRuns();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a second start while a view's cases run is dropped, and leaving still stops the first", async () => {
  const { run, leave, running, said } = await view();
  run([savedCase("a"), savedCase("b")], said);
  run([savedCase("c")], said);
  await settle();
  expect(running).toEqual([true]);
  leave();
  await settle();
  runs.end(0, {});
  await vi.advanceTimersByTimeAsync(2000);
  expect(running).toEqual([true, false]);
  expect(runs.bodies).toHaveLength(1);
  expect(said).not.toHaveBeenCalled();
});

test("once its cases ended a view says how many passed and may run others", async () => {
  const { run, running, said } = await view();
  runs.output = () => ({});
  run([savedCase("a")], said);
  await settle();
  expect(said.mock.calls).toEqual([[{ passed: 1, ran: 1 }]]);
  run([savedCase("a")]);
  await settle();
  expect(runs.bodies).toHaveLength(2);
  expect(running).toEqual([true, false, true, false]);
});

test("a view whose start is refused, as cases run elsewhere, says nothing and may run some after", async () => {
  const { run, running, said, runOne } = await view();
  const elsewhere = new AbortController();
  void runOne(savedCase("a"), elsewhere.signal);
  run([savedCase("b")], said);
  await settle();
  expect(running).toEqual([true, false]);
  expect(said).not.toHaveBeenCalled();
  elsewhere.abort();
  await settle();
  runs.output = () => ({});
  run([savedCase("b")], said);
  await settle();
  expect(said).toHaveBeenCalledTimes(1);
});
