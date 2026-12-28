import { ownerOf } from "../task/code/problems.js";
import { shortName } from "../tasks/sets.js";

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

/** A revert: whether it takes the file at `path` out of a draft that holds `files`. */
export type Revert = (path: string, files: DraftFiles) => boolean;

/** A draft's files without those any of `reverts` takes out, each deciding with the files as they were. */
export const without = (files: DraftFiles, reverts: readonly { readonly revert: Revert }[]): DraftFiles =>
  new Map([...files].filter(([path]) => !reverts.some(({ revert }) => revert(path, files))));

const manifest = "/task.yaml";

/**
 * The task directories of the working state: Published's `published`, and each whose manifest the draft adds; a task
 * the draft deletes stays, so that it can be reverted.
 */
export const workingTasks = (published: readonly string[], files: DraftFiles) => [
  ...new Set([
    ...published,
    ...[...files].flatMap(([path, text]) =>
      typeof text === "string" && path.endsWith(manifest) ? [path.slice(0, -manifest.length)] : [],
    ),
  ]),
];

/** Which of a draft's `files` are the task's at `path`: those whose nearest task of the working state it is. */
export const ownFiles = (files: DraftFiles, path: string, published: readonly string[]) => {
  const tasks = workingTasks(published, files);
  return [...files.keys()].filter(each => ownerOf(each, tasks) === path);
};

/** Reverting the task at `path`: every file of the working state's that the task owns. */
export const taskRevert =
  (path: string, published: readonly string[]): Revert =>
  (each, files) =>
    ownerOf(each, workingTasks(published, files)) === path;

/** Whether a draft deletes the manifest of the task at `path`, so that the task is not in it. */
export const deletesTask = (overlay: DraftFiles, path: string | undefined) =>
  path !== undefined && overlay.get(path + "/task.yaml") === null;

/** Whether a draft's `paths` hold a task's manifest, whose calls the test panel lists as Published has them. */
export const changesManifest = (paths: readonly string[]) => paths.some(path => path.endsWith("/task.yaml"));

/**
 * How many of a draft's `files` are the task's at `path`, Published's tasks being at `published`; none while the draft
 * has no changes, as a task's page then shows Published.
 */
export const taskChanges = (files: DraftFiles, path: string | undefined, published: readonly string[]) =>
  files.size === 0 ? undefined : path === undefined ? 0 : ownFiles(files, path, published).length;

/**
 * The header menu's rows for a draft's `files`: each task of the working state that owns any, by name, with how many it
 * owns, a task the draft adds named by its directory under `tasks/` and not `listed`; and how many no task owns.
 */
export function changedTasks(files: DraftFiles, tasks: readonly { name: string; path?: string }[]) {
  const listed = new Map(tasks.flatMap(({ name, path }) => (path === undefined ? [] : [[path, name] as const])));
  const working = workingTasks([...listed.keys()], files);
  const owners = [...files.keys()].map(each => ownerOf(each, working));
  const rows = working
    .map(path => ({
      name: listed.get(path) ?? path.replace(/^tasks\//, ""),
      count: owners.filter(owner => owner === path).length,
      listed: listed.has(path),
    }))
    .filter(({ count }) => count > 0)
    .sort((one, other) => one.name.localeCompare(other.name));
  return { rows, other: owners.filter(owner => owner === undefined).length };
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
    if (typeof text === "string") {
      return {
        label: shortName(name) + "/" + file,
        name: file,
        path: at,
        text,
        holds: overlay.has(at),
        published: before,
      };
    }
  }
  return undefined;
}
