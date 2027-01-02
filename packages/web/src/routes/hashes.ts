import type { filterStatuses } from "../runs/status.js";

import { notificationsRoute, runsRoute } from "./queries.js";
import { type AutomationTab, automationsRoute } from "./automations.js";
import { type TaskTab, tasksRoute } from "./tasks.js";
import { parsedHash } from "./parse.js";

export { automationTabs, type AutomationTab } from "./automations.js";
export { taskTabs, type TaskTab } from "./tasks.js";

/** The screens whose address is a word alone. */
const wordScreens = ["dashboard", "settings", "draft"] as const;

/** Where the URL's hash points: a screen, a page of it such as a task's on a tab or a run's call, or what narrows it. */
export interface Route {
  readonly view: "runs" | "tasks" | "automations" | "notifications" | "connections" | (typeof wordScreens)[number];
  /** The task whose page is open, by its name, or by its ID once it is a saved one: `taskAt` finds either. */
  readonly task?: string;
  /** The ID of the set that the list is narrowed to, "" for the default set. */
  readonly set?: string;
  /** The tab of a task's page, none when the address names none; the page then opens on its first. */
  readonly tab?: TaskTab;
  readonly runId?: string | undefined;
  readonly invocationId?: string | undefined;
  /** The ID of the automation whose runs the list is narrowed to when the view is opened. */
  readonly automation?: string;
  /** The status the run list is narrowed to. */
  readonly status?: (typeof filterStatuses)[number];
  readonly show?: "problems" | "failed";
  /** The automation whose page is open, by its ID, or "new" for an automation not saved yet. */
  readonly id?: string;
  readonly wfTab?: AutomationTab;
  /** The connection whose page is open, by its name, or by its ID in the live settings: `connectionAt` finds either. */
  readonly connection?: string;
}

/**
 * The route a hash names: `#tasks` with `/<name>` and `/<tab>`, or with `?set=<ID>`, `#draft`, the automations,
 * `#connections` with `/<name>`, `#settings`, `#dashboard`, or `#runs` with `/<runId>` and `/<invocationId>`, or
 * narrowed by a query. Each segment is escaped on
 * its own, so a name or an ID cannot reach another segment. A tab a task's page does not have is none, and anything else is the runs view.
 */
export function route(hash: string): Route {
  const parsed = parsedHash(hash);
  if (parsed === undefined) {
    return { view: "runs" };
  }
  const { query } = parsed;
  const [view, first, second] = parsed.segments;
  if (view === "tasks") {
    return tasksRoute({ first, second }, query);
  }
  // The second is what an automation was called before; only old links have it.
  if (view === "automations" || view === "workflows") {
    return automationsRoute(first, second, new URLSearchParams(query));
  }
  if (view === "connections") {
    return first ? { view, connection: first } : { view };
  }
  const screen = wordScreens.find(name => name === view);
  if (screen) {
    return { view: screen };
  }
  if (view === "notifications") {
    return notificationsRoute(query);
  }
  return view === "runs" ? runsRoute(first, second, query) : { view: "runs" };
}

/** The hash of an automation's page, on one of its tabs. */
export const automationHash = (id: string, tab?: AutomationTab) =>
  "#automations/" + encodeURIComponent(id) + (tab === undefined ? "" : "/" + tab);

/** The hash of a new automation, starting a task when the ID of one is given. */
export const newAutomationHash = (taskId?: string) =>
  "#automations/new" + (taskId === undefined ? "" : "?" + new URLSearchParams({ task: taskId }).toString());

/** The hash of a connection's page by its name or its ID, or of the connections without either. */
export const connectionHash = (address?: string) =>
  "#connections" + (address === undefined ? "" : "/" + encodeURIComponent(address));

/** The hash of a run, or of one call of it. */
export function runHash(runId: string, invocationId?: string) {
  const segments = ["runs", runId, ...(invocationId === undefined ? [] : [invocationId])];
  return "#" + segments.map(encodeURIComponent).join("/");
}

/** The hash of a task's page, by its name or its ID. */
export const taskHash = (address: string) => "#tasks/" + encodeURIComponent(address);

/** The hash of a task's page on one of its tabs. */
export const tabHash = (name: string, tab: TaskTab) => taskHash(name) + "/" + tab;

/** The hash of a list narrowed to the set with an ID, null for the default set, or of all that is in the list. */
export const setHash = (view: "tasks" | "automations", setId?: string | null) =>
  "#" + view + (setId === undefined ? "" : "?" + new URLSearchParams({ set: setId ?? "" }).toString());
