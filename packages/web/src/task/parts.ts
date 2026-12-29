import { type Route, tabHash, type TaskTab } from "../routes/hashes.js";
import { isUnloaded, type TaskEntry } from "../tasks/entries.js";
import { listRefreshMs } from "../runs/use-list.js";

/** Whether the page's task is `unloaded`, and the tab the page `last` showed, none when it has just opened. */
interface Shown {
  readonly unloaded: boolean;
  readonly last: TaskTab | undefined;
}

/** The tab in view. A task that does not load has only Overview, where its page stays or is asked for, and Code. */
function shownTab({ tab }: Route, { unloaded, last }: Shown): TaskTab {
  if (!unloaded) {
    return tab ?? "overview";
  }
  return (tab ?? last) === "overview" ? "overview" : "code";
}

/**
 * What a task's page shows and asks the server by the task's name: its tab, and how its runs are read, on the list's
 * interval while their tab is shown, else once for its count. The runs' interval of a task that does not load is never
 * active; `address`, its tab's, is then to replace one that names no tab, so that a person who repairs the task stays
 * there once it loads.
 */
export function pageParts(at: Route, shown: Shown, active: boolean) {
  const { unloaded } = shown;
  const tab = shownTab(at, shown);
  const runs = { ms: unloaded || tab === "runs" ? listRefreshMs : 0, active: active && !unloaded };
  // The page stays mounted under a workflow's route, which can name the task too.
  const unnamed = at.view === "tasks" && at.tab === undefined;
  return { tab, runs, address: unloaded && unnamed && at.task ? tabHash(at.task, tab) : undefined };
}

/** The task the test panel is for: while it does not load, as it `last` did on this page, to keep the panel's modes. */
export const testedTask = (task: TaskEntry, last: TaskEntry | undefined) => (isUnloaded(task) ? last : task);
