import { expect, test } from "vitest";

import { saveOffer, saveText, savedText } from "../../../../src/task/test-panel/save/offer.js";
import { runOf } from "../../../support/test-runs.js";

const tests = [3, 2, 1].map(n => ({ n, runId: "r" + String(n), pinned: new Set<string>() }));
const succeeded = runOf([], "succeeded");
const other = runOf([{ id: "root", name: "t", at: 0, output: { other: true } }], "succeeded");
const failed = runOf([], "failed");
const off = "Only a test that succeeded can be saved.";

test("the button saves the only test, and both of two compared, in the comparison's order", () => {
  const answers = new Map([
    ["r1", succeeded],
    ["r3", other],
  ]);
  expect(saveOffer([undefined, 1], tests, answers)).toEqual({
    saveable: [{ n: 1, answer: succeeded }],
    label: "Save test 1 as a case",
    off: undefined,
  });
  expect(saveOffer([3, 1], tests, answers)).toMatchObject({
    saveable: [
      { n: 3, answer: other },
      { n: 1, answer: succeeded },
    ],
    label: "Save tests 3 and 1 as cases",
  });
  // A test compared with itself is one test.
  expect(saveOffer([3, 3], tests, answers).label).toBe("Save test 3 as a case");
});

test("of two tests compared the one that succeeded is offered", () => {
  const answers = new Map([
    ["r1", failed],
    ["r2", succeeded],
  ]);
  expect(saveOffer([1, 2], tests, answers)).toMatchObject({
    saveable: [{ n: 2 }],
    label: "Save test 2 as a case",
    off: undefined,
  });
});

test("the button is off, and says why, while no test compared has succeeded", () => {
  const answers = new Map([
    ["r1", failed],
    ["r2", runOf([], "running")],
  ]);
  expect(saveOffer([undefined, 1], tests, answers)).toEqual({ saveable: [], label: "Save test 1 as a case", off });
  // Test 3's run is not read yet.
  expect(saveOffer([2, 3], tests, answers)).toEqual({ saveable: [], label: "Save tests 2 and 3 as cases", off });
});

test("the form says that saving starts a draft when it holds nothing, and the toast counts the cases", () => {
  const keeps = " Each case keeps its input and the answers its calls got, and expects the result it got.";
  expect(saveText(true)).toBe("Saves into the draft." + keeps);
  expect(saveText(false)).toBe("Saving starts a draft. Published stays as it is." + keeps);
  expect(savedText(1)).toBe("Saved 1 case to the draft. Publish the draft to keep them.");
  expect(savedText(2)).toBe("Saved 2 cases to the draft. Publish the draft to keep them.");
});
