import type { Route } from "./hashes.js";

/** The tabs of a task's page, the first being the one a page opens on. */
export const taskTabs = ["overview", "code", "runs", "workflows", "history"] as const;

export type TaskTab = (typeof taskTabs)[number];

/** The segments after the view's. */
interface Segments {
  readonly first: string | undefined;
  readonly second: string | undefined;
  readonly third: string | undefined;
}

/** The tasks: the list, with `?set=` narrowing it, or a task's page on one of its tabs, and History on a commit. */
export function tasksRoute({ first, second, third }: Segments, query: string | undefined): Route {
  const set = new URLSearchParams(query).get("set");
  if (!first) {
    return set ? { view: "tasks", set } : { view: "tasks" };
  }
  const tab = taskTabs.find(each => each === second) ?? "overview";
  return { view: "tasks", task: first, tab, ...(tab === "history" && third && { commit: third }) };
}
