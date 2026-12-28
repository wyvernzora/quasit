import { expect, test } from "vitest";

import { chooseTyped, openedText, openFromRun, settled, sourceOf } from "../../../src/task/test-panel/source.js";
import { addTest, testsOf } from "../../../src/task/test-panel/store.js";

const runId = "7f3a9c2e-0000-4000-8000-000000000000";

test("opening a panel from a run holds the run for its task, its input and answers to take and the focus to give", () => {
  expect(sourceOf("t/open")).toBeUndefined();
  openFromRun("t/open", runId);
  expect(sourceOf("t/open")).toEqual({ runId, choice: "run", pending: true, focus: true });
  expect(sourceOf("t/other")).toBeUndefined();
  settled("t/open", "pending");
  settled("t/open", "focus");
  expect(sourceOf("t/open")).toEqual({ runId, choice: "run", pending: false, focus: false });
});

test("Typed after the run was taken changes only the select; From run takes the run's input and answers again", () => {
  openFromRun("t/typed", runId);
  settled("t/typed", "pending");
  expect(chooseTyped("t/typed")).toBe(false);
  expect(sourceOf("t/typed")).toEqual({ runId, choice: "typed", pending: false, focus: true });
  openFromRun("t/typed", runId);
  expect(sourceOf("t/typed")).toEqual({ runId, choice: "run", pending: true, focus: true });
  chooseTyped("t/none");
  expect(sourceOf("t/none")).toBeUndefined();
});

test("Typed before the run was taken drops the run, so that nothing is taken when its read ends", () => {
  openFromRun("t/early", runId);
  expect(chooseTyped("t/early")).toBe(true);
  expect(sourceOf("t/early")).toBeUndefined();
  settled("t/early", "pending");
  expect(sourceOf("t/early")).toBeUndefined();
});

test("a task named as a member of every object holds its own run", () => {
  openFromRun("__proto__", runId);
  openFromRun("constructor", "other");
  expect(sourceOf("__proto__")?.runId).toBe(runId);
  expect(sourceOf("constructor")?.runId).toBe("other");
  expect(sourceOf("hasOwnProperty")).toBeUndefined();
});

test("the toast names the run as the run screens do and says that nothing ran", () => {
  expect(openedText(runId)).toBe(
    "Test opened with run 7f3a9c2e’s input. Nothing has run. Recorded answers are offered as pins.",
  );
});

test("opening a panel from a run, or choosing the run again, removes the task's listed tests, numbered on after", () => {
  addTest("t/clear", "a");
  addTest("t/clear", "b");
  addTest("t/kept", "c");
  openFromRun("t/clear", runId);
  expect(testsOf("t/clear")).toEqual([]);
  expect(testsOf("t/kept").map(test => test.runId)).toEqual(["c"]);
  addTest("t/clear", "d");
  openFromRun("t/clear", runId);
  expect(testsOf("t/clear")).toEqual([]);
  addTest("t/clear", "e");
  expect(testsOf("t/clear").map(({ n, runId }) => ({ n, runId }))).toEqual([{ n: 4, runId: "e" }]);
});
