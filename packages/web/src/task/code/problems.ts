import type { Diagnostic } from "../../api/check.js";
import { shortName } from "../../tasks/sets.js";

/** A note: a schema the check could not convert to types, typed as unknown, which a run does not need. */
export const isNote = ({ code }: Diagnostic) => code === "untyped";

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

const counted = (count: number, noun: string) => String(count) + " " + noun + (count === 1 ? "" : "s");

/** The heading of the Problems strip, in the design's words: the errors that keep the tests from running, then notes. */
export function problemsHeading(errors: number, notes: number) {
  const also = notes ? ", " + counted(notes, "note") : "";
  if (errors === 0) {
    return "No errors" + also + ".";
  }
  return counted(errors, "error") + also + ". Tests can’t run until they are fixed.";
}

/** The strip's heading for an answer of exactly the text shown; none over an older one, while it is being checked. */
export const stripHeading = (current: boolean, { errors, notes }: Pick<TaskProblems, "errors" | "notes">) =>
  current ? problemsHeading(errors, notes) : undefined;

/** The strip's last row: the errors elsewhere in the workspace, which may refuse a test that meets one. */
export const elsewhereText = (count: number) =>
  count === 1
    ? "1 error lies elsewhere in the workspace; a test that meets it may be refused."
    : String(count) + " errors lie elsewhere in the workspace; a test that meets one may be refused.";

/** Where a diagnostic is, as the Code tab's bar names a file: from the task's last segment, with its line. */
export const diagnosticPlace = ({ file, line }: Diagnostic, name: string, path: string) =>
  shortName(name) + file.slice(path.length) + (line === undefined ? "" : ":" + String(line));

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
