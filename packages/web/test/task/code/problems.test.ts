import { expect, test } from "vitest";

import type { Diagnostic } from "../../../src/api/check.js";
import {
  diagnosticPlace,
  elsewhereText,
  isNote,
  markedLines,
  problemPlace,
  problemsHeading,
  stripHeading,
  taskDiagnostics,
} from "../../../src/task/code/problems.js";

const at = (file: string, line?: number, code = "TS2322"): Diagnostic => ({
  file,
  code,
  message: "Type 'string' is not assignable to type 'number'.",
  ...(line !== undefined && { line }),
});
const path = "tasks/helpdesk/sum";

test("a diagnostic belongs to the task with the longest directory that holds it", () => {
  const paths = [path, "tasks/helpdesk/summary", "tasks/helpdesk/sum/inner", "tasks/other"];
  const found = [
    at(path + "/task.ts", 4),
    at("tasks/helpdesk/summary/task.ts", 1),
    at("tasks/helpdesk/sum/inner/task.ts", 2),
    at(path + "/task.yaml"),
    at("tasks/other/task.ts", 3),
  ];
  const sorted = taskDiagnostics(found, path, paths);
  expect(sorted).toEqual({ own: [found[0], found[3]], errors: 2, notes: 0, elsewhere: 3 });
  // The inner task's error is its own, not the task's that holds its directory.
  expect(taskDiagnostics(found, "tasks/helpdesk/sum/inner", paths)).toMatchObject({ own: [found[2]], elsewhere: 4 });
});

test("a diagnostic no task's directory holds, with no file or in no task, is counted elsewhere", () => {
  const found = [at(""), at("settings.json"), at(path + "/task.ts", 4)];
  expect(taskDiagnostics(found, path, [path])).toEqual({ own: [found[2]], errors: 1, notes: 0, elsewhere: 2 });
});

test("a schema typed as unknown is a note of its task, which neither blocks it nor counts elsewhere", () => {
  const untyped = at(path + "/task.yaml", 8, "untyped");
  const theirs = at("tasks/other/task.yaml", undefined, "untyped");
  expect(isNote(untyped)).toBe(true);
  expect(isNote(at(path + "/task.yaml"))).toBe(false);
  expect(taskDiagnostics([untyped, theirs], path, [path, "tasks/other"])).toEqual({
    own: [untyped],
    errors: 0,
    notes: 1,
    elsewhere: 0,
  });
});

test("the heading says none, one or how many errors keep the tests from running, notes counted after them", () => {
  expect(problemsHeading(0, 0)).toBe("No errors.");
  expect(problemsHeading(0, 1)).toBe("No errors, 1 note.");
  expect(problemsHeading(0, 2)).toBe("No errors, 2 notes.");
  expect(problemsHeading(1, 0)).toBe("1 error. Tests can’t run until they are fixed.");
  expect(problemsHeading(3, 0)).toBe("3 errors. Tests can’t run until they are fixed.");
  expect(problemsHeading(1, 2)).toBe("1 error, 2 notes. Tests can’t run until they are fixed.");
});

test("the last row says how many errors lie elsewhere and that a test that meets one may be refused", () => {
  expect(elsewhereText(1)).toBe("1 error lies elsewhere in the workspace; a test that meets it may be refused.");
  expect(elsewhereText(4)).toBe("4 errors lie elsewhere in the workspace; a test that meets one may be refused.");
});

test("a row names its file as the bar does, with its line when it has one", () => {
  expect(diagnosticPlace(at(path + "/task.ts", 4), "helpdesk/sum", path)).toBe("sum/task.ts:4");
  expect(diagnosticPlace(at(path + "/task.yaml"), "helpdesk/sum", path)).toBe("sum/task.yaml");
});

test("a row leads to the file it names in the task, at its line when it has one", () => {
  expect(problemPlace(at(path + "/task.yaml", 8), path)).toEqual({ name: "task.yaml", line: 8 });
  expect(problemPlace(at(path + "/cases/a.json"), path)).toEqual({ name: "cases/a.json", line: undefined });
});

test("the code marks the lines its own file's diagnostics name", () => {
  const found = [at(path + "/task.ts", 4), at(path + "/task.ts", 5), at(path + "/task.ts"), at(path + "/task.yaml", 2)];
  expect([...markedLines(found, path + "/task.ts")]).toEqual([4, 5]);
});

test("the strip's heading counts only an answer for exactly the text shown, else the check is being read", () => {
  const found = { own: [], errors: 2, notes: 0, elsewhere: 0 };
  expect(stripHeading(true, found)).toBe("2 errors. Tests can’t run until they are fixed.");
  expect(stripHeading(false, found)).toBeUndefined();
  expect(stripHeading(false, { ...found, errors: 0 })).toBeUndefined();
});
