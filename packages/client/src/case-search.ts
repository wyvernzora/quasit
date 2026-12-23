import { lstat, readdir } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";

/** A case file found in a workspace, with the task it belongs to and its name. */
export interface FoundCase {
  readonly task: string;
  readonly name: string;
  readonly path: string;
}

const isDirectory = async (path: string) => (await lstat(path).catch(() => undefined))?.isDirectory() === true;
const isFile = async (path: string) => (await lstat(path).catch(() => undefined))?.isFile() === true;

/**
 * Every `cases/*.json` of a task under `tasks/` and `workflows/` of the workspace, sorted by task and name. A root that
 * is a symbolic link is skipped and the walk follows no link below it, so nothing outside the workspace is read, and
 * mounted tasks, which lie outside both roots, are not searched. A task is named by its directory.
 */
export async function findCases(workspace: string): Promise<FoundCase[]> {
  const found: FoundCase[] = [];
  for (const root of ["tasks", "workflows"]) {
    const top = join(workspace, root);
    if (!(await isDirectory(top))) continue;
    for (const entry of await readdir(top, { recursive: true, withFileTypes: true })) {
      const directory = dirname(entry.parentPath);
      if (!entry.isFile() || !entry.name.endsWith(".json") || basename(entry.parentPath) !== "cases") continue;
      if (directory === top || !(await isFile(join(directory, "task.yaml")))) continue;
      const task = relative(top, directory).split(sep).join("/");
      found.push({ task, name: entry.name.slice(0, -".json".length), path: join(entry.parentPath, entry.name) });
    }
  }
  const order = (a: FoundCase, b: FoundCase) => (a.task < b.task ? -1 : a.task > b.task ? 1 : 0);
  return found.sort((a, b) => order(a, b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
