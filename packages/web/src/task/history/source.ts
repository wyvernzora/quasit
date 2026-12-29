import type { TaskEntry, TasksAnswer } from "../../tasks/entries.js";
import { unlistedText } from "../../tasks/unlisted.js";

/** The name of the task whose history is shown, or why there is none. */
export type HistorySource = { readonly none: string } | { readonly name: string };

/**
 * Where the history of `task` comes from. A server that reads a working tree has no commits, a task without a `path`
 * no directory whose commits it could list, and a task only the draft has is in no commit yet.
 */
export function historySource(
  task: TaskEntry,
  commit: string | undefined,
  published: TasksAnswer | undefined,
): HistorySource {
  if (commit === undefined) {
    return { none: "The server runs the working tree, so this task has no published commits." };
  }
  if (task.unlisted !== undefined) {
    return { none: unlistedText(task.unlisted) };
  }
  if (published === undefined) {
    return { none: "The history can be shown once the tasks of the deployed commit are read." };
  }
  if (published.unloaded.some(({ path }) => path === task.path)) {
    return { none: "This task does not load in the deployed commit, so its history cannot be shown." };
  }
  return published.tasks.some(({ path }) => path === task.path)
    ? { name: task.name }
    : { none: "This task is not published yet. Its history starts with the commit that publishes it." };
}
