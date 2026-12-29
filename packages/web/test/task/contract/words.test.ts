import { expect, test } from "vitest";

import { contractChip, fileError, inputNote, outputNote } from "../../../src/task/contract/words.js";

test("the notes of a task nobody calls say where its input comes from and where its output goes", () => {
  expect(inputNote([])).toBe("Workflows pass it as fixed input, and tests as typed input.");
  expect(outputNote([])).toBe("The run records it as the result.");
});

test("the notes name a task's callers without their sets, and count those past the eighth", () => {
  const passed = (names: string) =>
    "Callers pass this input: " + names + ". A new required field fails their calls until they pass it.";
  expect(inputNote(["ops/a"])).toBe(passed("a"));
  expect(outputNote(["ops/a"])).toBe("a reads this result.");
  expect(inputNote(["ops/a", "b"])).toBe(passed("a, b"));
  expect(outputNote(["ops/a", "b"])).toBe("a, b read this result.");
  const ten = "a b c d e f g h i j".split(" ");
  expect(inputNote(ten)).toBe(passed("a, b, c, d, e, f, g, h and 2 more"));
  expect(outputNote(ten)).toBe("a, b, c, d, e, f, g, h and 2 more read this result.");
});

test("the chip names the version shown, or tells whether the draft changes the contract", () => {
  const commit = "0123456789abcdef";
  expect(contractChip(commit, "empty", false)).toEqual({
    ...{ drafted: false, text: "Published 0123456. Editing starts a draft." },
  });
  expect(contractChip(commit, "changed", true)).toEqual({ drafted: true, text: "Changed in draft" });
  expect(contractChip(commit, "changed", false)).toEqual({ drafted: true, text: "Same as Published, in draft" });
  expect(contractChip(commit, "off", false)).toEqual({ drafted: false, text: "Published 0123456" });
  expect(contractChip(undefined, "off", false)).toEqual({ drafted: false, text: "Working tree" });
});

test("the line that keeps the file from being read is named before why the task does not load", () => {
  const unloaded = "a/task.yaml: Unknown field in manifest";
  expect(fileError("a: 1\nb: [", unloaded)).toBe("Error, line 2: This line is not valid YAML. Check its indentation.");
  expect(fileError("a: 1\nb: [\n\n", unloaded)).toBe(
    "Error, line 2: This line is not valid YAML. Check its indentation.",
  );
  expect(fileError("a: 1", unloaded)).toBe("Error, a/task.yaml: Unknown field in manifest");
  expect(fileError("a: 1", undefined)).toBeUndefined();
  expect(fileError(null, undefined)).toBeUndefined();
});
