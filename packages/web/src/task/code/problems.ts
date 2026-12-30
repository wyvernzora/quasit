import type { Diagnostic, UnreferencedBinding } from "@quasit/api";

import type { DraftState } from "../../draft/store.js";
import type { TaskEntry, TasksAnswer } from "../../tasks/entries.js";
import { namesApart, shortName } from "../../tasks/sets.js";
import type { WorkingTasks } from "../../tasks/working.js";

/**
 * A note, which keeps nothing from running: a schema the check could not convert to types, typed as unknown, or a grant
 * the code never calls.
 */
export const isNote = ({ code }: Diagnostic) => code === "untyped" || code === "unreferenced";

/**
 * The notes for the grants of `task` that the check found its code never calls, each by the target `tools` gives its
 * alias, with the alias where another grant has the same target.
 */
export function uncalledNotes(unreferenced: readonly UnreferencedBinding[], { path = "", tools }: TaskEntry) {
  const names = namesApart(
    tools,
    ({ target }) => target,
    ({ target, alias }) => target + " as " + alias,
  );
  return unreferenced
    .filter(({ file }) => file === path + "/task.yaml")
    .map(({ file, alias }): Diagnostic => {
      const name = names[tools.findIndex(each => each.alias === alias)] ?? alias;
      return { file, code: "unreferenced", message: name + " is granted but task.ts never calls it." };
    });
}

/** The task a file belongs to: the one with the longest directory that holds it, since tasks may hold other tasks. */
export const ownerOf = (file: string, paths: readonly string[]) =>
  paths
    .filter(path => file.startsWith(path + "/"))
    .reduce<string | undefined>(
      (best, path) => (best === undefined || path.length > best.length ? path : best),
      undefined,
    );

/**
 * What `POST /check` found that belongs to the task at `path`, among the tasks at `paths`: its own diagnostics, how
 * many are errors and how many notes, and how many errors lie elsewhere in the workspace, in another task, in no task
 * or in no file, which do not keep its tests from running but may refuse a test that meets one.
 */
export function taskDiagnostics(diagnostics: readonly Diagnostic[], path: string, paths: readonly string[]) {
  const own = diagnostics.filter(({ file }) => ownerOf(file, paths) === path);
  const notes = own.filter(isNote).length;
  const elsewhere = diagnostics.filter(each => !own.includes(each) && !isNote(each)).length;
  return { own, errors: own.length - notes, notes, elsewhere };
}

export type TaskProblems = ReturnType<typeof taskDiagnostics>;

/** Nothing found, as for a task the check has not answered for or does not check. */
export const noProblems: TaskProblems = { own: [], errors: 0, notes: 0, elsewhere: 0 };

/** A directory whose task does not load, as the list of tasks names it. */
type Unloaded = TasksAnswer["unloaded"][number];

const transpiled = /^task\.ts:(\d+):(\d+): /;
const parsed = / at line (\d+), column (\d+)/;

/**
 * Why a task does not load, as the check words it for the first directory that does not: the server's message starts
 * with the file, at a commit after the commit's name, and gives a transpiler's or a YAML parser's position in its text.
 */
export function loadDiagnostic({ path, message }: Unloaded): Diagnostic {
  const named = message.slice(message.indexOf(path + "/"));
  const end = named.indexOf(": ");
  const text = named.slice(end + 2);
  const position = transpiled.exec(text) ?? parsed.exec(text);
  return {
    file: named.slice(0, end),
    ...(position && { line: Number(position[1]), column: Number(position[2]) }),
    code: "invalid",
    message: text.replace(transpiled, ""),
  };
}

/**
 * How the list of tasks stands to the text shown: of exactly it, still to be read for it, or not to be had, as its read
 * failed or the change it waits for could not be stored.
 */
export function listState(
  { settled, error }: Pick<WorkingTasks, "settled" | "error">,
  { saving, failure }: Pick<DraftState, "saving" | "failure">,
) {
  if (failure !== undefined) {
    return "unknown";
  }
  if (saving || !settled) {
    return "reading";
  }
  return error === undefined ? "current" : "unknown";
}

interface Answers {
  /** Whether the check's answer is of exactly the text shown. */
  readonly check: boolean;
  readonly list: ReturnType<typeof listState>;
}

/**
 * What the strip shows of a task, whether it is of exactly the text shown, and else whether what is of it is being read.
 * The check stops at the first directory that does not load, so for another one, `unloaded`, the error is the one the
 * list of tasks gives.
 */
export function shownProblems(found: TaskProblems, unloaded: Unloaded | undefined, { check, list }: Answers) {
  if (unloaded === undefined || found.own.length > 0 || found.elsewhere === 0) {
    return { found, current: check, reading: !check };
  }
  return {
    found: { ...found, own: [loadDiagnostic(unloaded)], errors: 1 },
    current: check && list === "current",
    reading: !check || list === "reading",
  };
}

const counted = (count: number, noun: string) => String(count) + " " + noun + (count === 1 ? "" : "s");

/** The heading of the Problems strip, in the design's words: the errors that keep the tests from running, then notes. */
export function problemsHeading(errors: number, notes: number) {
  const also = notes ? ", " + counted(notes, "note") : "";
  if (errors === 0) {
    return "No errors" + also + ".";
  }
  return counted(errors, "error") + also + ". Tests can’t run until they are fixed.";
}

/** The strip's heading for an answer of exactly the text shown; none over an older one. */
export const stripHeading = (current: boolean, { errors, notes }: Pick<TaskProblems, "errors" | "notes">) =>
  current ? problemsHeading(errors, notes) : undefined;

/** The strip's last row: the errors elsewhere in the workspace, which may refuse a test that meets one. */
export const elsewhereText = (count: number) =>
  count === 1
    ? "1 error lies elsewhere in the workspace; a test that meets it may be refused."
    : String(count) + " errors lie elsewhere in the workspace; a test that meets one may be refused.";

const atLine = (file: string, line: number | undefined) => file + (line === undefined ? "" : ":" + String(line));

/** Where a diagnostic is, as the Code tab's bar names a file: from the last segment of the task's `path`, with its line. */
export const diagnosticPlace = ({ file, line }: Diagnostic, path: string) =>
  atLine(shortName(path) + file.slice(path.length), line);

/** Why a task does not load, in words: the file and the error, without the commit the server read it at. */
export function loadErrorText(unloaded: Unloaded) {
  const found = loadDiagnostic(unloaded);
  return diagnosticPlace(found, unloaded.path) + ": " + found.message;
}

/** The same by the file's whole path, for a page that does not say which task it is about. */
export function pathedLoadErrorText(unloaded: Unloaded) {
  const { file, line, message } = loadDiagnostic(unloaded);
  return atLine(file, line) + ": " + message;
}

/** A place in one of a task's files, by the file's path in the task, and its line when it is known. */
export interface FilePlace {
  readonly name: string;
  readonly line: number | undefined;
}

/** Where a row about the task at `path` leads: the file its diagnostic names, at its line. */
export const problemPlace = ({ file, line }: Diagnostic, path: string): FilePlace => ({
  name: file.slice(path.length + 1),
  line,
});

/** The lines of the file `path` that a diagnostic names, which the code marks. */
export const markedLines = (diagnostics: readonly Diagnostic[], path: string) =>
  new Set(diagnostics.flatMap(({ file, line }) => (file === path && line !== undefined ? [line] : [])));

/** What the editor marks in the file `path`: the errors of the task's own there, from a `current` check only. */
export const editorMarks = (current: boolean, found: TaskProblems, path: string) =>
  current
    ? found.own
        .filter(each => each.file === path && !isNote(each))
        .map(({ line, column, message }) => ({ line, column, message }))
    : [];
