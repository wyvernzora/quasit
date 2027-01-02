import type { OverlayBody } from "@quasit/api";

import { nameAt } from "../tasks/directory.js";
import { ownerOf } from "../task/code/problems.js";

import type { DraftFiles } from "./server.js";

/** A draft's files with the page's changed texts laid over them by path, none taking a path out of the draft. */
export function layTexts(overlay: DraftFiles, wants: ReadonlyMap<string, string | undefined>): DraftFiles {
  const files = new Map(overlay);
  for (const [path, text] of wants) {
    if (text === undefined) {
      files.delete(path);
    } else {
      files.set(path, text);
    }
  }
  return files;
}

/** What a read of the tasks sends for the draft: its files when it changes any, else nothing. */
export const overlayBody = (files: DraftFiles): OverlayBody =>
  files.size > 0 ? { overlay: Object.fromEntries(files) } : {};

/** A revert: whether it takes the file at `path` out of a draft that holds `files`. */
export type Revert = (path: string, files: DraftFiles) => boolean;

/** A draft's files without those any of `reverts` takes out, each deciding with the files as they were. */
export const without = (files: DraftFiles, reverts: readonly { readonly revert: Revert }[]): DraftFiles =>
  new Map([...files].filter(([path]) => !reverts.some(({ revert }) => revert(path, files))));

const manifest = "/task.yaml";

/**
 * The directories that own files: Published's `published`, and each whose manifest the draft holds, as a text or as a
 * deletion; a task the draft deletes stays, so that it can be reverted.
 */
const workingTasks = (published: readonly string[], files: DraftFiles) => [
  ...new Set([
    ...published,
    ...[...files.keys()].flatMap(path => (path.endsWith(manifest) ? [path.slice(0, -manifest.length)] : [])),
  ]),
];

/** Reverting the task at `path`: every file of the working state's that the task owns. */
export const taskRevert =
  (path: string, published: readonly string[]): Revert =>
  (each, files) =>
    ownerOf(each, workingTasks(published, files)) === path;

/** Whether a draft deletes the manifest of the task at `path`, so that the task is not in it. */
export const deletesTask = (overlay: DraftFiles, path: string | undefined) =>
  path !== undefined && overlay.get(path + "/task.yaml") === null;

/** How many of a draft's `files` each task of the working state owns, by its path, those that own none left out. */
function ownerCounts(files: DraftFiles, published: readonly string[]) {
  const working = workingTasks(published, files);
  const counts = new Map<string, number>();
  for (const file of files.keys()) {
    const owner = ownerOf(file, working);
    if (owner !== undefined) {
      counts.set(owner, (counts.get(owner) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * How many of a draft's `files` are the task's at `path`, Published's tasks being at `published`; none while the draft
 * has no changes, as a task's page then shows Published.
 */
export const taskChanges = (files: DraftFiles, path: string | undefined, published: readonly string[]) =>
  files.size === 0 ? undefined : path === undefined ? 0 : (ownerCounts(files, published).get(path) ?? 0);

/**
 * The header menu's rows for a draft's `files`: each task of the working state that owns any, by name, with how many it
 * owns, Published's tasks being at `published`; and how many no task owns.
 */
export function changedTasks(files: DraftFiles, published: readonly string[]) {
  const rows = [...ownerCounts(files, published)]
    .map(([path, count]) => ({ name: nameAt(path), count }))
    .sort((one, other) => one.name.localeCompare(other.name));
  return { rows, other: files.size - rows.reduce((owned, { count }) => owned + count, 0) };
}
