import { lstat, readdir, realpath } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";

import type { Case } from "@quasit/catalog";

import { readCaseFile } from "./files.js";
import { checkTaskName } from "./manifest.js";

/** A case file found, with the task it belongs to, its name and how to read it, rejecting with why it is no case. */
export interface FoundCase {
  readonly task: string;
  readonly name: string;
  readonly read: () => Promise<Case>;
}

/** The order cases are replayed in: by task, then by name. */
export const caseOrder = (a: FoundCase, b: FoundCase) =>
  a.task < b.task ? -1 : a.task > b.task ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

const isDirectory = async (path: string) => (await lstat(path).catch(() => undefined))?.isDirectory() === true;
const isFile = async (path: string) => (await lstat(path).catch(() => undefined))?.isFile() === true;

/**
 * Every `cases/*.json` of a task under `tasks/` of the workspace, sorted by task and name. A `tasks/` that is a
 * symbolic link is skipped and the walk follows no link below it, so nothing outside the workspace is read, and
 * mounted tasks, which lie outside `tasks/`, are not searched. A task is named by its directory. The search starts at
 * the workspace's real path.
 */
export async function findCases(workspace: string): Promise<FoundCase[]> {
  const found: FoundCase[] = [];
  // The workspace's real path, as git reads it: `link/..` names the directory above the link's target, not above `link`.
  const tasksRoot = join(await realpath(workspace).catch(() => workspace), "tasks");
  if (!(await isDirectory(tasksRoot))) {
    return found;
  }
  for (const entry of await readdir(tasksRoot, { recursive: true, withFileTypes: true })) {
    const directory = dirname(entry.parentPath);
    if (!entry.isFile() || !entry.name.endsWith(".json") || basename(entry.parentPath) !== "cases") {
      continue;
    }
    if (directory === tasksRoot || !(await isFile(join(directory, "task.yaml")))) {
      continue;
    }
    const task = relative(tasksRoot, directory).split(sep).join("/");
    const path = join(entry.parentPath, entry.name);
    const read = async () => {
      await checkTaskName(directory, task);
      return readCaseFile(path);
    };
    found.push({ task, name: entry.name.slice(0, -".json".length), read });
  }
  return found.sort(caseOrder);
}
