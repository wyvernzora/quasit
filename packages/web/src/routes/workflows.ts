import type { Route } from "./hashes.js";

/** The tabs of a workflow's page, the first being the one a page opens on. */
export const workflowTabs = ["runs", "config", "code"] as const;

export type WorkflowTab = (typeof workflowTabs)[number];

/**
 * The workflows: the list, with `?set=` narrowing it, a workflow's page by its ID on one of its tabs, or `new`, with
 * `?task=` for what the new workflow starts.
 */
export function workflowsRoute(first: string | undefined, second: string | undefined, query: URLSearchParams): Route {
  if (!first) {
    const set = query.get("set");
    return { view: "workflows", ...(set !== null && { set }) };
  }
  if (first !== "new") {
    return { view: "workflows", id: first, wfTab: workflowTabs.find(tab => tab === second) ?? "runs" };
  }
  const task = query.get("task");
  return { view: "workflows", id: "new", ...(task && { task }) };
}
