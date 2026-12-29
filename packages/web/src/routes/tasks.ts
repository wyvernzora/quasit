import type { Route } from "./hashes.js";

/** The tabs of a task's page, the first being the one a page opens on. */
export const taskTabs = ["overview", "code", "test", "runs", "workflows", "history"] as const;

export type TaskTab = (typeof taskTabs)[number];

/** The segments after the view's. */
interface Segments {
  readonly first: string | undefined;
  readonly second: string | undefined;
  readonly rest: readonly string[];
}

/**
 * The tasks: the list, with `?set=` narrowing it, or a task's page on one of its tabs, Code on the file whose path in the
 * task the further segments are, and History on a commit; without a tab when the address names none the page has.
 */
export function tasksRoute({ first, second, rest }: Segments, query: string | undefined): Route {
  const set = new URLSearchParams(query).get("set");
  if (!first) {
    return set ? { view: "tasks", set } : { view: "tasks" };
  }
  const tab = taskTabs.find(each => each === second);
  const file = rest.join("/");
  return {
    view: "tasks",
    task: first,
    ...(tab !== undefined && { tab }),
    ...(tab === "history" && rest[0] && { commit: rest[0] }),
    ...(tab === "code" && file && { file }),
  };
}
