import { expect, test } from "vitest";

import type { Diagnostic } from "@quasit/api";

import {
  diagnosticPlace,
  elsewhereText,
  isNote,
  listState,
  loadDiagnostic,
  loadErrorText,
  markedLines,
  pathedLoadErrorText,
  problemPlace,
  problemsHeading,
  shownProblems,
  stripHeading,
  taskDiagnostics,
  uncalledNotes,
} from "../../../src/task/code/problems.js";
import { taskAt } from "../../support/fake-tasks.js";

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

test("a grant the code never calls is a note of its task that names the target, or the alias until the list has it", () => {
  const task = { ...taskAt(path), tools: [{ alias: "save", target: "kv/set" }] };
  const unreferenced = [
    { file: path + "/inner/task.yaml", alias: "save" },
    { file: path + "/task.yaml", alias: "save" },
    { file: path + "/task.yaml", alias: "find" },
  ];
  const notes = uncalledNotes(unreferenced, task);
  expect(notes).toEqual([
    { file: path + "/task.yaml", code: "unreferenced", message: "kv/set is granted but task.ts never calls it." },
    { file: path + "/task.yaml", code: "unreferenced", message: "find is granted but task.ts never calls it." },
  ]);
  expect(taskDiagnostics(notes, path, [path])).toEqual({ own: notes, errors: 0, notes: 2, elsewhere: 0 });
  const [note] = notes;
  expect(note && problemPlace(note, path)).toEqual({ name: "task.yaml", line: undefined });
});

test("the notes of two grants of one target name their aliases, also when the code calls one of them", () => {
  const tools = [
    { alias: "get", target: "kv/get" },
    { alias: "other", target: "kv/get" },
    { alias: "save", target: "kv/set" },
  ];
  const unreferenced = ["other", "save"].map(alias => ({ file: path + "/task.yaml", alias }));
  expect(uncalledNotes(unreferenced, { ...taskAt(path), tools }).map(({ message }) => message)).toEqual([
    "kv/get as other is granted but task.ts never calls it.",
    "kv/set is granted but task.ts never calls it.",
  ]);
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
  expect(diagnosticPlace(at(path + "/task.ts", 4), path)).toBe("sum/task.ts:4");
  expect(diagnosticPlace(at(path + "/task.yaml"), path)).toBe("sum/task.yaml");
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

const unloaded = {
  path,
  message: "3604fa611eaa:" + path + "/task.yaml: Invalid YAML (BAD_INDENT) at line 3, column 1",
};
const others = taskDiagnostics([at("tasks/helpdesk/a/task.yaml")], path, [path, "tasks/helpdesk/a"]);

test("why a task does not load is worded as the check words it, at its file and its position when it has one", () => {
  const yaml = { file: path + "/task.yaml", code: "invalid", message: "Invalid YAML (BAD_INDENT) at line 3, column 1" };
  expect(loadDiagnostic(unloaded)).toEqual({ ...yaml, line: 3, column: 1 });
  const message = path + "/task.ts: task.ts:1:17: Expression expected.";
  const code = { file: path + "/task.ts", code: "invalid", message: "Expression expected." };
  expect(loadDiagnostic({ path, message })).toEqual({ ...code, line: 1, column: 17 });
  expect(loadDiagnostic({ path, message: path + "/task.yaml: Missing manifest" })).toEqual({
    ...{ file: path + "/task.yaml", code: "invalid", message: "Missing manifest" },
  });
});

test("why a task does not load names the file as the bar does, and never the commit it was read at", () => {
  expect(loadErrorText(unloaded)).toBe("sum/task.yaml:3: Invalid YAML (BAD_INDENT) at line 3, column 1");
  expect(loadErrorText({ path, message: path + "/task.yaml: Missing manifest" })).toBe(
    "sum/task.yaml: Missing manifest",
  );
});

test("why a task does not load names the whole path of the file where no page says which task it is", () => {
  expect(pathedLoadErrorText(unloaded)).toBe(path + "/task.yaml:3: Invalid YAML (BAD_INDENT) at line 3, column 1");
});

test("a task that does not load shows its own error when the check stopped at another that does not", () => {
  const { found, current } = shownProblems(others, unloaded, { check: true, list: "current" });
  expect(found).toEqual({ own: [loadDiagnostic(unloaded)], errors: 1, notes: 0, elsewhere: 1 });
  expect(stripHeading(current, found)).toBe("1 error. Tests can’t run until they are fixed.");
});

test("a load error listed for older text is not counted for the text shown", () => {
  const reading = { current: false, reading: true };
  expect(shownProblems(others, unloaded, { check: true, list: "reading" })).toMatchObject(reading);
  expect(shownProblems(others, unloaded, { check: false, list: "current" })).toMatchObject(reading);
});

test("a load error of a list that cannot be read is neither counted nor said to be read", () => {
  const { found, ...answered } = shownProblems(others, unloaded, { check: true, list: "unknown" });
  expect(found.own).toEqual([loadDiagnostic(unloaded)]);
  expect(answered).toEqual({ current: false, reading: false });
  expect(shownProblems(others, unloaded, { check: false, list: "unknown" }).reading).toBe(true);
});

test("the list of tasks is of the text shown once it is read again for the stored draft, unless that read or the write failed", () => {
  const stored = { saving: false, failure: undefined };
  expect(listState({ settled: true }, stored)).toBe("current");
  expect(listState({ settled: false }, stored)).toBe("reading");
  expect(listState({ settled: true }, { ...stored, saving: true })).toBe("reading");
  expect(listState({ settled: true, error: "Failed to fetch" }, stored)).toBe("unknown");
  expect(listState({ settled: false, error: "Failed to fetch" }, stored)).toBe("reading");
  expect(listState({ settled: true }, { saving: true, failure: "Failed to fetch" })).toBe("unknown");
});

test("the check's own answer stands when it names the task, finds nothing at all, or the task loads", () => {
  const own = taskDiagnostics([at(path + "/task.ts", 3), at("tasks/other/task.ts")], path, [path]);
  const none = taskDiagnostics([], path, [path]);
  const answers = { check: true, list: "reading" } as const;
  const current = { current: true, reading: false };
  expect(shownProblems(own, unloaded, answers)).toEqual({ found: own, ...current });
  expect(shownProblems(none, unloaded, answers)).toEqual({ found: none, ...current });
  expect(shownProblems(others, undefined, answers)).toEqual({ found: others, ...current });
  const unanswered = { check: false, list: "current" } as const;
  expect(shownProblems(others, undefined, unanswered)).toEqual({ found: others, current: false, reading: true });
});
