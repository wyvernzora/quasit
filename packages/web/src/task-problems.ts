import type { Diagnostic } from "./api.js";
import { shortName } from "./task-sets.js";

/** What `POST /check` found under one task's directory, the only part the task's Code tab shows. */
export const taskDiagnostics = (diagnostics: readonly Diagnostic[], path: string) =>
  diagnostics.filter(({ file }) => file.startsWith(path + "/"));

/** The heading of the Problems strip: none, or how many errors keep the tests from running. */
export function problemsHeading(errors: number) {
  if (errors === 0) return "No errors.";
  return String(errors) + (errors === 1 ? " error" : " errors") + ". Tests can’t run until they are fixed.";
}

/** Where a diagnostic is, as the Code tab's bar names a file: from the task's last segment, with its line. */
export const diagnosticPlace = ({ file, line }: Diagnostic, name: string, path: string) =>
  shortName(name) + file.slice(path.length) + (line === undefined ? "" : ":" + String(line));

/** Whether a diagnostic is about the task's manifest, whose row opens the Overview tab. */
export const aboutManifest = ({ file }: Diagnostic, path: string) => file === path + "/task.yaml";

/** The lines of the file `path` that a diagnostic names, which the code marks. */
export const markedLines = (diagnostics: readonly Diagnostic[], path: string) =>
  new Set(diagnostics.flatMap(({ file, line }) => (file === path && line !== undefined ? [line] : [])));
