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
