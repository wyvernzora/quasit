import { deletesTask, ownerCounts, workingTasks } from "../draft/overlay.js";
import type { DraftFiles } from "../draft/server.js";
import type { DraftState } from "../draft/store.js";

import { unreadName } from "./directory.js";
import type { TaskEntry, TasksAnswer } from "./entries.js";
import { setOf } from "./sets.js";
import type { WorkingTasks } from "./working.js";

export const pathsOf = (tasks: readonly { readonly path?: string | undefined }[]) =>
  tasks.flatMap(({ path }) => (path === undefined ? [] : [path]));

/** Published's tasks whose manifest the draft deletes, which only Revert task can bring back. */
export const deletedTasks = ({ published }: Pick<WorkingTasks, "published">, files: DraftFiles) =>
  (published?.tasks ?? []).filter(({ path }) => deletesTask(files, path));

/** The tasks that own the draft's files: those read, and those the draft deletes. */
export function owningTasks(tasks: Pick<WorkingTasks, "data" | "published">, files: DraftFiles) {
  const held = new Set(pathsOf(tasks.data?.tasks ?? []));
  const deleted = deletedTasks(tasks, files).filter(({ path }) => path !== undefined && !held.has(path));
  return [...(tasks.data?.tasks ?? []), ...deleted];
}

/** The directories that decide which files are a task's, with those whose manifest the draft holds. */
export const owningPaths = ({ data, published }: Pick<WorkingTasks, "data" | "published">) =>
  pathsOf([...(published?.tasks ?? []), ...(data?.tasks ?? [])]);

/** The directory of the task `name` when the draft deletes it: Published's task, or the one whose `unreadName` it is. */
export function deletedPath(name: string, tasks: Pick<WorkingTasks, "published">, files: DraftFiles) {
  const path =
    deletedTasks(tasks, files).find(task => task.name === name)?.path ??
    workingTasks([], files).find(each => unreadName(each) === name);
  return deletesTask(files, path) ? path : undefined;
}

/** A task of the draft that is not among the tasks read, as its directory tells of it. */
const unreadTask = (path: string, files: DraftFiles): TaskEntry => ({
  name: unreadName(path),
  path,
  driver: typeof files.get(path + "/task.md") === "string" ? "inference" : "typescript",
  description: "The tasks could not be read with it",
  tools: [],
});

/** The tasks with `task` after the last of its set, or after all of them. */
function placed(tasks: readonly TaskEntry[], task: TaskEntry) {
  const last = tasks.findLastIndex(({ name }) => setOf(name) === setOf(task.name));
  return tasks.toSpliced(last < 0 ? tasks.length : last + 1, 0, task);
}

/**
 * The tasks last read, without those the draft deletes and those that were only in the draft and are no longer: after
 * a refused read they are of an earlier state of the draft.
 */
function readTasks({ data, published }: WorkingTasks, { files, stored }: Pick<DraftState, "files" | "stored">) {
  const deployed = published && new Set(pathsOf(published.tasks));
  const inPlace = (path: string) =>
    deployed === undefined || deployed.has(path) || typeof stored.get(path + "/task.yaml") === "string";
  return (data?.tasks ?? []).filter(({ path }) => path === undefined || (inPlace(path) && !deletesTask(files, path)));
}

/**
 * The tasks the list and the pages show: those read, and last in its set each directory whose manifest the draft
 * stores and the read did not list, by path in `unread`; and the draft's marks on them. While a read is still to answer
 * for what is stored, a directory it may list is not called unread. None when no tasks were read and the draft holds no
 * manifest.
 */
export function shownTasks(working: WorkingTasks, draft: Pick<DraftState, "files" | "stored">) {
  const { files, stored } = draft;
  const read = readTasks(working, draft);
  const settled = working.settled || working.error !== undefined;
  const listed = new Set(pathsOf(working.data?.tasks ?? []));
  const unread = settled
    ? workingTasks([], stored).filter(path => !listed.has(path) && !deletesTask(stored, path))
    : [];
  if (working.data === undefined && unread.length === 0) {
    return undefined;
  }
  const tasks = unread.map(path => unreadTask(path, stored)).reduce(placed, read);
  return { tasks, unread: new Set(unread), marks: draftMarks(files, tasks, working.published) };
}

/** Whether the draft adds the task at `path`, Published having none there. */
export const isAdded = (published: TasksAnswer, path: string) => !pathsOf(published.tasks).includes(path);

export type DraftMark = "In draft" | "Changed in draft";

/**
 * What the draft makes of each task it holds files of, by path: changed when Published has it, else, or while that is
 * unknown, only that it is in the draft; none at all while the draft changes nothing.
 */
export function draftMarks(files: DraftFiles, tasks: readonly TaskEntry[], published: WorkingTasks["published"]) {
  if (files.size === 0) {
    return undefined;
  }
  const deployed = new Set(pathsOf(published?.tasks ?? []));
  const owners = ownerCounts(files, pathsOf(tasks)).keys();
  return new Map(
    [...owners].map((path): [string, DraftMark] => [path, deployed.has(path) ? "Changed in draft" : "In draft"]),
  );
}
