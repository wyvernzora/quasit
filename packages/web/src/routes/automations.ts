import type { Route } from "./hashes.js";

/** The tabs of an automation's page, the first being the one a page opens on. */
export const automationTabs = ["runs", "config", "code"] as const;

export type AutomationTab = (typeof automationTabs)[number];

/**
 * The automations: the list, with `?set=` narrowing it, an automation's page by its ID on one of its tabs, or `new`,
 * with `?task=` for what the new automation starts.
 */
export function automationsRoute(first: string | undefined, second: string | undefined, query: URLSearchParams): Route {
  if (!first) {
    const set = query.get("set");
    return { view: "automations", ...(set !== null && { set }) };
  }
  if (first !== "new") {
    return { view: "automations", id: first, wfTab: automationTabs.find(tab => tab === second) ?? "runs" };
  }
  const task = query.get("task");
  return { view: "automations", id: "new", ...(task && { task }) };
}
