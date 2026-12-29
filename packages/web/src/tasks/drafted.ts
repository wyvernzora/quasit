import { deletesTask, ownerCounts } from "../draft/overlay.js";
import type { DraftFiles } from "../draft/server.js";

import { markedDirectory, markedName } from "./directory.js";
import type { TaskEntry, TasksAnswer } from "./entries.js";
import { setOf } from "./sets.js";
import type { WorkingTasks } from "./working.js";

type Read = Pick<WorkingTasks, "data" | "published">;

export const pathsOf = (tasks: readonly { readonly path?: string | undefined }[]) =>
  tasks.flatMap(({ path }) => (path === undefined ? [] : [path]));

/** The tasks with the directory's entry after the last of its set, or after all of them. */
function placed(tasks: readonly TaskEntry[], { path, message }: TasksAnswer["unloaded"][number]) {
  const name = markedName(path);
  const last = tasks.findLastIndex(task => setOf(task.name) === setOf(name));
  return tasks.toSpliced(last < 0 ? tasks.length : last + 1, 0, { name, path, description: message, tools: [] });
}

/** What an answer lists: its tasks, and last in its set each directory whose task does not load. */
export const entriesOf = (answer: TasksAnswer | undefined) =>
  (answer?.unloaded ?? []).reduce(placed, answer?.tasks ?? []);

/** What Published lists whose manifest the draft deletes, which only Revert task can bring back. */
export const deletedTasks = ({ published }: Pick<Read, "published">, files: DraftFiles) =>
  entriesOf(published).filter(({ path }) => deletesTask(files, path));

/** The entries that own the draft's files: those read, and those the draft deletes. */
export function owningTasks(tasks: Read, files: DraftFiles) {
  const read = entriesOf(tasks.data);
  const held = new Set(pathsOf(read));
  return [...read, ...deletedTasks(tasks, files).filter(({ path }) => path !== undefined && !held.has(path))];
}

/** The directories that decide which files are a task's, with those whose manifest the draft holds. */
export const owningPaths = ({ data, published }: Read) => pathsOf([...entriesOf(published), ...entriesOf(data)]);

/** The directory of the task `name` when the draft deletes it: that of Published's task, or the one a mark names. */
export function deletedPath(name: string, tasks: Pick<Read, "published">, files: DraftFiles) {
  const path = deletedTasks(tasks, files).find(task => task.name === name)?.path ?? markedDirectory(name);
  return deletesTask(files, path) ? path : undefined;
}

/** What the list and the pages show, and the draft's marks on it; none until any tasks were read. */
export function shownTasks({ data, published }: Read, files: DraftFiles) {
  const tasks = entriesOf(data);
  return data && { tasks, marks: draftMarks(files, tasks, published) };
}

/** Whether the draft adds the task at `path`, Published having none there, not even one that does not load. */
export const isAdded = (published: TasksAnswer, path: string) => !pathsOf(entriesOf(published)).includes(path);

export type DraftMark = "In draft" | "Changed in draft";

/**
 * What the draft makes of each task it holds files of, by path: changed when Published has it, else, or while that is
 * unknown, only that it is in the draft; none at all while the draft changes nothing.
 */
export function draftMarks(files: DraftFiles, tasks: readonly TaskEntry[], published: Read["published"]) {
  if (files.size === 0) {
    return undefined;
  }
  const deployed = new Set(pathsOf(entriesOf(published)));
  const owners = ownerCounts(files, pathsOf(tasks)).keys();
  return new Map(
    [...owners].map((path): [string, DraftMark] => [path, deployed.has(path) ? "Changed in draft" : "In draft"]),
  );
}
