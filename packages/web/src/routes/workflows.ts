import type { Route } from "./hashes.js";

/** The tabs of a workflow's page, the first being the one a page opens on. */
export const workflowTabs = ["runs", "config", "code"] as const;

export type WorkflowTab = (typeof workflowTabs)[number];

/**
 * The workflows: the list, with `?folder=` narrowing it, a workflow's page by its ID on one of its tabs, or `new`, with
 * `?folder=` and `?task=` for what the new workflow starts filed under and with, or `?copy=` for the workflow it copies.
 */
export function workflowsRoute(first: string | undefined, second: string | undefined, query: URLSearchParams): Route {
  const folder = query.get("folder");
  const filed = folder === null ? {} : { folder };
  if (!first) {
    return { view: "workflows", ...filed };
  }
  if (first !== "new") {
    return { view: "workflows", id: first, wfTab: workflowTabs.find(tab => tab === second) ?? "runs" };
  }
  const task = query.get("task");
  const copy = query.get("copy");
  return { view: "workflows", id: "new", ...filed, ...(task && { task }), ...(copy && { copy }) };
}
