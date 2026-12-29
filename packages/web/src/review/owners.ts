import { workingTasks } from "../draft/overlay.js";
import type { DraftFiles } from "../draft/server.js";
import { changedFiles, fileCount } from "../draft/words.js";
import { shortCommit } from "../runs/words.js";
import { ownerOf } from "../task/code/problems.js";
import { shortName } from "../tasks/sets.js";

/** A task as `GET /tasks` lists it, without a `path` when it lists none of its files. */
interface ListedTask {
  readonly name: string;
  readonly path?: string;
}

/** A path of the workspace with who owns it. */
export interface Owned {
  readonly path: string;
  /** The path as the History tab labels a file: from the last segment of its owner's name. */
  readonly label: string;
  /** What it is in: its task's short name, else its directory's last segment. */
  readonly within: string;
  /** The listed task that owns it, by its full name. */
  readonly task?: string;
}

const directoryOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

/**
 * Tells who owns a path while the draft holds `files`: the working state's nearest task that holds it, as the header's
 * menu of changes tells, under its name when `tasks` lists it and its directory when the draft adds it. A path in no
 * task is in its own directory, and one at the root in nothing but itself.
 */
export function ownership(files: DraftFiles, tasks: readonly ListedTask[]) {
  const listed = new Map(tasks.flatMap(({ name, path }) => (path === undefined ? [] : [[path, name] as const])));
  const working = workingTasks([...listed.keys()], files);
  return (path: string): Owned => {
    const directory = ownerOf(path, working) ?? directoryOf(path);
    if (directory === "") {
      return { path, label: path, within: path };
    }
    const task = listed.get(directory);
    const within = shortName(task ?? directory);
    return { path, label: within + path.slice(directory.length), within, ...(task !== undefined && { task }) };
  };
}

/** The draft's changed paths, sorted, each with its owner. */
export const changedPaths = (files: DraftFiles, tasks: readonly ListedTask[]) =>
  [...files.keys()].sort().map(ownership(files, tasks));

/** What the changed paths are in: the listed tasks that own any, then the directories of the others. */
export const ownerNames = (owned: readonly Owned[]) => [
  ...new Set([
    ...owned.filter(({ task }) => task !== undefined).map(({ within }) => within),
    ...owned.map(({ within }) => within),
  ]),
];

/** The review's line under its title: the commit the changes go on, how many files they are and what they are in. */
export const reviewSub = (commit: string, owned: readonly Owned[]) =>
  owned.length === 0
    ? "No changed files. Published " + shortCommit(commit) + " is what runs."
    : "On top of Published " +
      shortCommit(commit) +
      " · " +
      changedFiles(owned.length) +
      " in " +
      ownerNames(owned).join(", ");

/** The commit message a publish starts with: the task it updates, how many, or how many files when no task owns any. */
export function messagePrefill(owned: readonly Owned[]) {
  const tasks = [...new Set(owned.flatMap(({ task }) => task ?? []))];
  const [first] = tasks;
  if (first === undefined) {
    return "Update " + fileCount(owned.length);
  }
  return "Update " + (tasks.length === 1 ? shortName(first) : String(tasks.length) + " tasks");
}
