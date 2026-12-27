import { expect, test } from "vitest";

import type { Diagnostic } from "../src/api.js";
import { aboutManifest, diagnosticPlace, markedLines, problemsHeading, taskDiagnostics } from "../src/task-problems.js";

const at = (file: string, line?: number): Diagnostic => ({
  file,
  code: "TS2322",
  message: "Type 'string' is not assignable to type 'number'.",
  ...(line !== undefined && { line }),
});
const path = "tasks/helpdesk/sum";

test("the strip keeps only what is under the task's directory, not a task whose name starts the same", () => {
  const found = [
    at(path + "/task.ts", 4),
    at("tasks/helpdesk/summary/task.ts", 1),
    at("tasks/other.ts"),
    at(path + "/task.yaml"),
  ];
  expect(taskDiagnostics(found, path)).toEqual([found[0], found[3]]);
});

test("the heading says none, one or how many errors keep the tests from running", () => {
  expect(problemsHeading(0)).toBe("No errors.");
  expect(problemsHeading(1)).toBe("1 error. Tests can’t run until they are fixed.");
  expect(problemsHeading(3)).toBe("3 errors. Tests can’t run until they are fixed.");
});

test("a row names its file as the bar does, with its line when it has one", () => {
  expect(diagnosticPlace(at(path + "/task.ts", 4), "helpdesk/sum", path)).toBe("sum/task.ts:4");
  expect(diagnosticPlace(at(path + "/task.yaml"), "helpdesk/sum", path)).toBe("sum/task.yaml");
});

test("only a diagnostic of the manifest opens the Overview tab", () => {
  expect(aboutManifest(at(path + "/task.yaml"), path)).toBe(true);
  expect(aboutManifest(at(path + "/task.ts"), path)).toBe(false);
});

test("the code marks the lines its own file's diagnostics name", () => {
  const found = [at(path + "/task.ts", 4), at(path + "/task.ts", 5), at(path + "/task.ts"), at(path + "/task.yaml", 2)];
  expect([...markedLines(found, path + "/task.ts")]).toEqual([4, 5]);
});
