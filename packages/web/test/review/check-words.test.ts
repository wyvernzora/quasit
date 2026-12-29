import { expect, test } from "vitest";

import { checkLines, checkTitle } from "../../src/review/check-words.js";
import { ownership } from "../../src/review/owners.js";

const ownerOf = ownership(new Map([["tasks/fresh/task.yaml", "x"]]), [
  { name: "helpdesk/triage", path: "tasks/helpdesk/triage" },
]);
const error = { file: "tasks/helpdesk/triage/task.ts", line: 23, code: "type", message: "Cannot find name 'x'." };
const note = { file: "tasks/helpdesk/triage/task.yaml", code: "untyped", message: "A schema is not typed." };

const check = (...diagnostics: (typeof error | typeof note | { file: string; code: string; message: string })[]) => ({
  ok: diagnostics.length === 0,
  diagnostics,
});

test("a check lists each error where it is, as a changed file is labelled, and no note beside them", () => {
  const found = check(
    error,
    note,
    { ...error, file: "tasks/fresh/task.ts" },
    { file: "", code: "load", message: "No." },
  );
  expect(checkTitle(found, ["triage"])).toBe("3 errors in the check");
  expect(checkLines(found, ownerOf)).toEqual([
    "Error: triage/task.ts:23 Cannot find name 'x'.",
    "Error: fresh/task.ts:23 Cannot find name 'x'.",
    "Error: No.",
  ]);
  expect(checkTitle(check(error), ["triage"])).toBe("1 error in the check");
});

test("a check that passed names what the changes are in", () => {
  expect(checkTitle(check(), ["triage", "fresh"])).toBe("Check passed: no errors in triage, fresh");
});

test("a check that failed for its notes alone says it did not pass and lists them", () => {
  expect(checkTitle(check(note), ["triage"])).toBe("The check did not pass");
  expect(checkLines(check(note), ownerOf)).toEqual(["Note: triage/task.yaml A schema is not typed."]);
});
