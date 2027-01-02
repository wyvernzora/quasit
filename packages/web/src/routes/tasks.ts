import type { Route } from "./hashes.js";

/** The tabs of a task's page, the first being the one a page opens on. */
export const taskTabs = ["overview", "code", "test", "runs", "workflows", "history"] as const;

export type TaskTab = (typeof taskTabs)[number];

/** The segments after the view's. */
interface Segments {
  readonly first: string | undefined;
  readonly second: string | undefined;
}

/**
 * The tasks: the list, with `?set=` narrowing it, or a task's page on one of its tabs, without a tab when the address
 * names none the page has.
 */
export function tasksRoute({ first, second }: Segments, query: string | undefined): Route {
  const set = new URLSearchParams(query).get("set");
  if (!first) {
    return { view: "tasks", ...(set !== null && { set }) };
  }
  const tab = taskTabs.find(each => each === second);
  return {
    view: "tasks",
    task: first,
    ...(tab !== undefined && { tab }),
  };
}
