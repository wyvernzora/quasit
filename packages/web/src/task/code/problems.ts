import type { Diagnostic } from "@quasit/api";

import type { TasksAnswer } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";

/**
 * A note, which keeps nothing from running: a schema the check could not convert to types, typed as unknown, or a grant
 * the code never calls.
 */
export const isNote = ({ code }: Diagnostic) => code === "untyped" || code === "unreferenced";

/** The task a file belongs to: the one with the longest directory that holds it, since tasks may hold other tasks. */
export const ownerOf = (file: string, paths: readonly string[]) =>
  paths
    .filter(path => file.startsWith(path + "/"))
    .reduce<string | undefined>(
      (best, path) => (best === undefined || path.length > best.length ? path : best),
      undefined,
    );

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

const counted = (count: number, noun: string) => String(count) + " " + noun + (count === 1 ? "" : "s");

/** The heading of the Problems strip, in the design's words: the errors that keep the tests from running, then notes. */
export function problemsHeading(errors: number, notes: number) {
  const also = notes ? ", " + counted(notes, "note") : "";
  if (errors === 0) {
    return "No errors" + also + ".";
  }
  return counted(errors, "error") + also + ". Tests can’t run until they are fixed.";
}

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
