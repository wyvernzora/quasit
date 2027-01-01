import { expect, test } from "vitest";

import { saveOffer } from "../../../../src/task/test-panel/save/offer.js";
import { runOf } from "../../../support/test-runs.js";

const tests = [3, 2, 1].map(n => ({ n, runId: "r" + String(n), pinned: new Set<string>() }));
const failed = runOf([], "failed");
const off = "Only a test that succeeded can be saved.";

test("the button is off, and says why, while no test compared has succeeded", () => {
  const answers = new Map([
    ["r1", failed],
    ["r2", runOf([], "running")],
  ]);
  expect(saveOffer([undefined, 1], tests, answers)).toEqual({ saveable: [], label: "Save test 1 as a case", off });
  // Test 3's run is not read yet.
  expect(saveOffer([2, 3], tests, answers)).toEqual({ saveable: [], label: "Save tests 2 and 3 as cases", off });
});
