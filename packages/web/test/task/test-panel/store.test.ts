import { expect, test } from "vitest";

import { openFromRun } from "../../../src/task/test-panel/source.js";
import { addTest, leavePanel, testsOf, updateTests } from "../../../src/task/test-panel/store.js";

test("the last five tests of a task are kept, and none once the panel is opened from a run, numbered on after", () => {
  for (const runId of ["a", "b", "c", "d", "e", "f"]) {
    addTest("t1", { runId, versionId: "v", answers: [] });
  }
  expect(testsOf("t1").tests.map(({ n, runId }) => [n, runId])).toEqual([
    [6, "f"],
    [5, "e"],
    [4, "d"],
    [3, "c"],
    [2, "b"],
  ]);
  openFromRun("t1", { runId: "a", input: {}, recorded: [] });
  expect(testsOf("t1").tests).toEqual([]);
  addTest("t1", { runId: "g", versionId: "v", answers: [] });
  expect(testsOf("t1").tests).toEqual([{ n: 7, runId: "g", versionId: "v", answers: [] }]);
});

test("why a test was not started goes with its panel, and when that is opened from a run", () => {
  updateTests("t2", { refusal: "Nothing was started." });
  leavePanel("t2");
  expect(testsOf("t2").refusal).toBeUndefined();
  updateTests("t2", { refusal: "Nothing was started." });
  openFromRun("t2", { runId: "a", input: {}, recorded: [] });
  expect(testsOf("t2").refusal).toBeUndefined();
});
