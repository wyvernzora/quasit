import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";

import { type Case, parseCase } from "./case-file.js";
import { ClientError } from "./server-request.js";

/** A case name, which cannot leave its `cases/` directory. */
export const caseName = /^[a-z0-9][a-z0-9_-]*$/;

/** A segment of a task name as the catalog accepts one, so a name cannot leave the roots either. */
const segment = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;

export function checkCaseName(name: string) {
  if (!caseName.test(name))
    throw new ClientError(
      `The case name ${JSON.stringify(name)} must be lowercase letters, digits, - and _, starting with a letter or digit`,
    );
}

/**
 * The directory of the task `task` in the workspace at `workspace`: `tasks/<task>` or `workflows/<task>`, whichever
 * holds a `task.yaml`. A task is found by its directory, so a task whose manifest gives another `name` has none.
 */
export async function taskDirectory(workspace: string, task: string) {
  const parts = task.split("/");
  if (parts.every(part => segment.test(part)))
    for (const root of ["tasks", "workflows"]) {
      const directory = join(workspace, root, ...parts);
      if ((await lstat(join(directory, "task.yaml")).catch(() => undefined))?.isFile()) return directory;
    }
  throw new ClientError(`No task.yaml of ${JSON.stringify(task)} is under tasks/ or workflows/ of ${workspace}`);
}

/** Read and check a case file, or reject with the reason it is not one, naming its path. */
export async function readCaseFile(path: string): Promise<Case> {
  const text = await readFile(path, "utf8").catch(() => {
    throw new ClientError("The case " + path + " could not be read");
  });
  const parsed = parseCase(text);
  if ("fault" in parsed) throw new ClientError("The case " + path + " is not a case: " + parsed.fault);
  return parsed.case;
}

/** The path of the case `name` of the task whose directory is `directory`. */
export function casePath(directory: string, name: string) {
  checkCaseName(name);
  return join(directory, "cases", name + ".json");
}
