import { deletesTask } from "../draft/overlay.js";
import type { DraftFiles } from "../draft/server.js";
import { loadErrorText } from "../task/code/problems.js";

import { nameAt } from "./directory.js";
import type { TaskEntry, TasksAnswer } from "./entries.js";
import { setOf } from "./sets.js";
import type { WorkingTasks } from "./working.js";

type Read = Pick<WorkingTasks, "data" | "published">;

export const pathsOf = (tasks: readonly { readonly path?: string | undefined }[]) =>
  tasks.flatMap(({ path }) => (path === undefined ? [] : [path]));

/** The tasks with that of a directory whose task does not load after the last of its set, or after all of them. */
function placed(tasks: readonly TaskEntry[], unloaded: TasksAnswer["unloaded"][number]) {
  const { path } = unloaded;
  const name = nameAt(path);
  const last = tasks.findLastIndex(task => setOf(task.name) === setOf(name));
  const entry = { name, path, description: loadErrorText(unloaded), tools: [] };
  return tasks.toSpliced(last < 0 ? tasks.length : last + 1, 0, entry);
}

/** What an answer lists: its tasks, and last in its set each that does not load. */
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

/** Whether the draft adds the task at `path`, Published having none there, not even one that does not load. */
export const isAdded = (published: TasksAnswer, path: string) => !pathsOf(entriesOf(published)).includes(path);
