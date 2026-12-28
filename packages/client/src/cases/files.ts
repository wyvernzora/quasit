import { constants } from "node:fs";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { parse } from "yaml";

import { type Case, caseName, caseText, parseCase } from "@quasit/catalog";

import { ClientError, isObject } from "../server/request.js";

/** A segment of a task name as the catalog accepts one, so a name cannot leave `tasks/` either. */
const segment = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;

export function checkCaseName(name: string) {
  if (!caseName.test(name))
    throw new ClientError(
      `The case name ${JSON.stringify(name)} must be lowercase letters, digits, - and _, starting with a letter or digit`,
    );
}

/** Whether `path` is a directory, or with `file` a regular file, itself: a symbolic link is neither. */
const isReal = async (path: string, file = false) => {
  const found = await lstat(path).catch(() => undefined);
  return (file ? found?.isFile() : found?.isDirectory()) === true;
};

/** How the catalog reads a manifest: text keys, the core schema, no custom tags and no aliases. */
const manifestOptions = { stringKeys: true, schema: "core", resolveKnownTags: false, maxAliasCount: 0 } as const;

/**
 * Check that the text of the manifest in `directory`, when there is one, names the task `task`, by giving no `name` or
 * that one. A case of a directory whose manifest names another task would run that other task's code. The manifest is
 * read as the catalog reads it, so the two agree on its name. A manifest that is not YAML is left to the server, whose
 * refusal names the line at fault.
 */
export function checkManifestName(text: string | undefined, directory: string, task: string) {
  let manifest: unknown;
  try {
    manifest = text === undefined ? undefined : (parse(text, manifestOptions) as unknown);
  } catch {
    manifest = undefined;
  }
  const name = isObject(manifest) ? manifest.name : undefined;
  if (name !== undefined && name !== task)
    throw new ClientError(`The task.yaml in ${directory} names another task than ${JSON.stringify(task)}`);
}

/** `checkManifestName` of the `task.yaml` in `directory`. */
export async function checkTaskName(directory: string, task: string) {
  checkManifestName(await readFile(join(directory, "task.yaml"), "utf8").catch(() => undefined), directory, task);
}

/**
 * The directory of the task `task` in the workspace at `workspace`, `tasks/<task>`, when it holds a `task.yaml` whose
 * manifest names that task. No component below the workspace may be a symbolic link, so a case is never read or
 * written outside it.
 */
export async function taskDirectory(workspace: string, task: string) {
  const parts = task.split("/");
  const directory = join(workspace, "tasks", ...parts);
  if (!parts.every(part => segment.test(part)) || !(await isReal(join(directory, "task.yaml"), true)))
    throw new ClientError(`No task.yaml of ${JSON.stringify(task)} is under tasks/ of ${workspace}`);
  const steps = ["tasks", ...parts].map((_, at, all) => join(workspace, ...all.slice(0, at + 1)));
  for (const step of steps)
    if (!(await isReal(step))) throw new ClientError(step + " is a symbolic link or no directory");
  await checkTaskName(directory, task);
  return directory;
}

/** Read and check a case file, or reject with the reason it is not one, naming its path. A link is not followed. */
export async function readCaseFile(path: string): Promise<Case> {
  const unread = () => new ClientError("The case " + path + " could not be read");
  if (!(await isReal(dirname(path)))) throw unread();
  const text = await readFile(path, { encoding: "utf8", flag: constants.O_RDONLY | constants.O_NOFOLLOW }).catch(() => {
    throw unread();
  });
  return caseOf(text, path);
}

/** The case a case file's text holds, or a rejection with the reason it holds none, naming its path. */
export function caseOf(text: string, path: string): Case {
  const parsed = parseCase(text);
  if ("fault" in parsed) throw new ClientError("The case " + path + " is not a case: " + parsed.fault);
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
    if (!(await isReal(dirname(path)))) throw new Error("Linked");
    const flag = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW;
    await writeFile(path, caseText(saved), { flag });
  } catch {
    throw new ClientError("The case " + path + " could not be written");
  }
  return path;
}
