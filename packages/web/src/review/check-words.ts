import type { CheckAnswer, Diagnostic } from "../api/check.js";
import { counted } from "../draft/words.js";
import { isNote } from "../task/code/problems.js";

import type { Owned } from "./owners.js";

/** What a check found, from `POST /check` or a publish it refused. */
export type CheckFound = Pick<CheckAnswer, "ok" | "diagnostics">;

/** How many errors a check found: every diagnostic but the notes. */
export const errorCount = ({ diagnostics }: CheckFound) => diagnostics.filter(each => !isNote(each)).length;

/**
 * The Check panel's line: that the check passed for what the changes are in, how many errors it found, or that it did
 * not pass for its notes alone, which the server refuses to publish too.
 */
export function checkTitle(found: CheckFound, names: readonly string[]) {
  const errors = errorCount(found);
  if (errors > 0) {
    return counted(errors, "error") + " in the check";
  }
  return found.ok ? "Check passed: no errors in " + names.join(", ") : "The check did not pass";
}

function lineOf(found: Diagnostic, ownerOf: (path: string) => Owned) {
  const kind = isNote(found) ? "Note: " : "Error: ";
  if (found.file === "") {
    return kind + found.message;
  }
  const line = found.line === undefined ? "" : ":" + String(found.line);
  return kind + ownerOf(found.file).label + line + " " + found.message;
}

/** A line for each error of a check, where it is, as a changed file is labelled, and why; for notes alone, each note. */
export function checkLines(found: CheckFound, ownerOf: (path: string) => Owned) {
  const errors = found.diagnostics.filter(each => !isNote(each));
  return (errors.length > 0 ? errors : found.diagnostics).map(each => lineOf(each, ownerOf));
}
