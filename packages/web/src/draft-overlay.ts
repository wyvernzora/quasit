import type { DraftFiles } from "./server-drafts.js";
import { ownerOf } from "./task-problems.js";
import { shortName } from "./task-sets.js";

/**
 * A change not yet stored: the file's new text, or none when its path leaves the draft, as a text equal to Published's
 * or a revert takes it out. Each change is its own object, so that a write's answer tells it from one made since.
 */
export interface Unsent {
  readonly text: string | undefined;
}

/** A draft's files with the unsent changes laid over them by path. */
export function laid(overlay: DraftFiles, unsent: ReadonlyMap<string, Unsent>): DraftFiles {
  const files = new Map(overlay);
  for (const [path, { text }] of unsent)
    if (text === undefined) files.delete(path);
    else files.set(path, text);
  return files;
}

/** Whether two file sets hold the same paths with the same texts. */
export const sameFiles = (one: DraftFiles, other: DraftFiles) =>
  one.size === other.size && [...one].every(([path, text]) => other.get(path) === text);

/**
 * Which of a draft's `paths` are the task's at `path`: under its directory and under no longer one of `taskPaths`, as
 * a problem belongs to the task with the longest directory that holds its file.
 */
export const ownPaths = (paths: readonly string[], path: string, taskPaths: readonly string[]) =>
  paths.filter(each => ownerOf(each, taskPaths) === path);

/** Whether a draft deletes the manifest of the task at `path`, so that the task is not in it. */
export const deletesTask = (overlay: DraftFiles, path: string | undefined) =>
  path !== undefined && overlay.get(path + "/task.yaml") === null;

/** Whether a draft's `paths` hold a task's manifest, whose calls the test panel lists only as Published has them. */
export const changesManifest = (paths: readonly string[]) => paths.some(path => path.endsWith("/task.yaml"));

/**
 * How many of a draft's `files` are the task's at `path`, among the tasks at `taskPaths`; none while the draft has no
 * changes, as a task's page then shows Published.
 */
export const taskChanges = (files: DraftFiles, path: string | undefined, taskPaths: readonly string[]) =>
  files.size === 0 ? undefined : path === undefined ? 0 : ownPaths([...files.keys()], path, taskPaths).length;

/**
 * The header menu's rows for a draft's `paths`: each task of `tasks` that owns any, by name, with how many it owns, and
 * how many no listed task owns.
 */
export function changedTasks(paths: readonly string[], tasks: readonly { name: string; path?: string }[]) {
  const listed = tasks.flatMap(({ name, path }) => (path === undefined ? [] : [{ name, path }]));
  const taskPaths = listed.map(({ path }) => path);
  const rows = listed
    .map(({ name, path }) => ({ name, count: ownPaths(paths, path, taskPaths).length }))
    .filter(({ count }) => count > 0)
    .sort((one, other) => one.name.localeCompare(other.name));
  return { rows, other: paths.filter(each => ownerOf(each, taskPaths) === undefined).length };
}

/**
 * The file a task's Code tab shows: its `task.ts`, else its `task.md`, at its `path`, its text the draft's when the
 * draft holds it, else Published's; none when the draft deletes it and Published has no other. Also whether the draft
 * holds it, and Published's text of it, which a change equal to it takes out of the draft.
 */
export function shownFile(
  name: string,
  path: string,
  published: Readonly<Record<string, string>>,
  overlay: DraftFiles,
) {
  for (const file of ["task.ts", "task.md"]) {
    const at = path + "/" + file;
    const before = Object.hasOwn(published, at) ? published[at] : undefined;
    const text = overlay.has(at) ? overlay.get(at) : before;
    if (typeof text === "string")
      return {
        label: shortName(name) + "/" + file,
        name: file,
        path: at,
        text,
        holds: overlay.has(at),
        published: before,
      };
  }
  return undefined;
}
