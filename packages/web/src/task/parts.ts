import type { Route, TaskTab } from "../routes/hashes.js";
import { listRefreshMs } from "../runs/use-list.js";

/**
 * What a task's page shows and asks the server by the task's name: its tab, whether it can be tested, and how its runs
 * are read, on the list's interval while their tab is shown, else once for its count. The page of an `unread` manifest
 * has no name to ask by, so it is the Code tab alone, and its runs' interval is never active.
 */
export function pageParts(at: Route, unread: boolean, active: boolean) {
  const tab: TaskTab = unread ? "code" : (at.tab ?? "overview");
  const runs = { ms: unread || tab === "runs" ? listRefreshMs : 0, active: active && !unread };
  return { tab, tests: !unread, runs };
}
