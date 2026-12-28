import { constants } from "node:fs";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { type Case, caseName, caseText, parseCase } from "@quasit/catalog";

import { ClientError } from "../server/request.js";

import { checkTaskName } from "./manifest.js";

/** A segment of a task name as the catalog accepts one, so a name cannot leave `tasks/` either. */
const taskNameSegment = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;

export function checkCaseName(name: string) {
  if (!caseName.test(name)) {
    throw new ClientError(
      `The case name ${JSON.stringify(name)} must be lowercase letters, digits, - and _, starting with a letter or digit`,
    );
  }
}

/** Whether `path` is a directory itself: a symbolic link is not one. */
const isRealDirectory = async (path: string) => {
  const found = await lstat(path).catch(() => undefined);
  return found?.isDirectory() === true;
};
/** Whether `path` is a regular file itself: a symbolic link is not one. */
const isRealFile = async (path: string) => {
  const found = await lstat(path).catch(() => undefined);
  return found?.isFile() === true;
};

/**
 * The directory of the task `task` in the workspace at `workspace`, `tasks/<task>`, when it holds a `task.yaml` whose
 * manifest names that task. No component below the workspace may be a symbolic link, so a case is never read or
 * written outside it.
 */
export async function taskDirectory(workspace: string, task: string) {
  const parts = task.split("/");
  const directory = join(workspace, "tasks", ...parts);
  if (!parts.every(part => taskNameSegment.test(part)) || !(await isRealFile(join(directory, "task.yaml")))) {
    throw new ClientError(`No task.yaml of ${JSON.stringify(task)} is under tasks/ of ${workspace}`);
  }
  const steps = ["tasks", ...parts].map((_, index, segments) => join(workspace, ...segments.slice(0, index + 1)));
  for (const step of steps) {
    if (!(await isRealDirectory(step))) {
      throw new ClientError(step + " is a symbolic link or no directory");
    }
  }
  await checkTaskName(directory, task);
  return directory;
}

/** Read and check a case file, or reject with the reason it is not one, naming its path. A link is not followed. */
export async function readCaseFile(path: string): Promise<Case> {
  const unreadable = () => new ClientError("The case " + path + " could not be read");
  if (!(await isRealDirectory(dirname(path)))) {
    throw unreadable();
  }
  const text = await readFile(path, { encoding: "utf8", flag: constants.O_RDONLY | constants.O_NOFOLLOW }).catch(() => {
    throw unreadable();
  });
  return caseOf(text, path);
}

/** The case a case file's text holds, or a rejection with the reason it holds none, naming its path. */
export function caseOf(text: string, path: string): Case {
  const parsed = parseCase(text);
  if ("fault" in parsed) {
    throw new ClientError("The case " + path + " is not a case: " + parsed.fault);
  }
  return parsed.case;
}

/** The path of the case `name` of the task whose directory is `directory`. */
export function casePath(directory: string, name: string) {
  checkCaseName(name);
  return join(directory, "cases", name + ".json");
}

/** Write a case, replacing one of the same name, and resolve with its path. A link is not followed. */
export async function writeCase(directory: string, name: string, saved: Case) {
  const path = casePath(directory, name);
  try {
    await mkdir(join(directory, "cases"), { recursive: true });
    if (!(await isRealDirectory(dirname(path)))) {
      throw new Error("Linked");
    }
    const flag = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW;
    await writeFile(path, caseText(saved), { flag });
  } catch {
    throw new ClientError("The case " + path + " could not be written");
  }
  return path;
}
