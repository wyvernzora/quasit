import type { TaskEntry, TasksAnswer } from "../../tasks/entries.js";
import { unlistedText } from "../../tasks/unlisted.js";

/** A task's history: the name Published has for its directory, which `GET /history` asks by; or why there is none. */
export type HistorySource = { readonly none: string } | { readonly published: string; readonly dir: string };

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
  const deployed = published.tasks.find(({ path }) => path === task.path);
  return deployed === undefined
    ? { none: "This task is not published yet. Its history starts with the commit that publishes it." }
    : { published: deployed.name, dir: task.path };
}
