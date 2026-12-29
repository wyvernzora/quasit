import { isCaseFile, parseCase } from "@quasit/catalog/case";

import { type FileSources, taskFiles } from "../task/code/files.js";
import { nameAt } from "../tasks/directory.js";

/** A saved case of a task in the working state. */
export interface SavedCase {
  readonly task: string;
  /** Its path from the workspace root, which identifies it. */
  readonly path: string;
  /** Its name in the task's `cases/`. */
  readonly file: string;
  /** What people call it: the name it carries, else its file's without `.json`. */
  readonly name: string;
  readonly text: string;
  /** The case its text holds, or why it holds none. */
  readonly parsed: ReturnType<typeof parseCase>;
}

const cases = "cases/";

/** The saved cases of the task in `directory` in the working state, sorted by file name. */
export const savedCases = (directory: string, sources: FileSources): SavedCase[] =>
  taskFiles(directory, sources)
    .filter(({ name }) => name.startsWith(cases) && isCaseFile(name.slice(cases.length)))
    .map(({ name: inTask, path, text }) => {
      const file = inTask.slice(cases.length);
      const parsed = parseCase(text);
      const name = ("case" in parsed ? parsed.case.name : undefined) ?? file.slice(0, -".json".length);
      return { task: nameAt(directory), path, file, name, text, parsed };
    });
