import type { Route, TaskTab } from "../routes/hashes.js";
import { isUnloaded, type TaskEntry } from "../tasks/entries.js";
import { listRefreshMs } from "../runs/use-list.js";

/**
 * What a task's page shows and asks the server by the task's name: its tab, and how its runs are read, on the list's
 * interval while their tab is shown, else once for its count. The page of a directory whose task is `unloaded` has no
 * name to ask by, so it is the Code tab alone, and its runs' interval is never active.
 */
export function pageParts(at: Route, unloaded: boolean, active: boolean) {
  const tab: TaskTab = unloaded ? "code" : (at.tab ?? "overview");
  const runs = { ms: unloaded || tab === "runs" ? listRefreshMs : 0, active: active && !unloaded };
  return { tab, runs };
}

/**
 * The task the test panel is for: the one shown, or while that does not load the one that last loaded in its
 * directory, to keep its modes.
 */
export function testedTask(task: TaskEntry, last: TaskEntry | undefined) {
  if (!isUnloaded(task)) {
    return task;
  }
  return last?.path === task.path ? last : undefined;
}
