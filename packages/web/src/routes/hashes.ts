import type { filterStatuses } from "../runs/status.js";

import { notificationsRoute, runsRoute } from "./queries.js";
import { type WorkflowTab, workflowsRoute } from "./workflows.js";
import { type TaskTab, tasksRoute } from "./tasks.js";
import { parsedHash } from "./parse.js";

export { workflowTabs, type WorkflowTab } from "./workflows.js";
export { taskTabs, type TaskTab } from "./tasks.js";

/** The console's screens that have an address and a sidebar entry but are not built yet. */
export const unbuilt = ["dashboard", "settings"] as const;

export type Unbuilt = (typeof unbuilt)[number];

/** The screens whose address is a word alone. */
const wordScreens = [...unbuilt, "draft"] as const;

/** Where the URL's hash points: a screen, a page of it such as a task's on a tab or a run's call, or what narrows it. */
export interface Route {
  readonly view: "runs" | "tasks" | "draft" | "workflows" | "notifications" | "connections" | Unbuilt;
  /** The task whose page is open, by its name, or by its ID once it is a saved one: `taskAt` finds either. */
  readonly task?: string;
  /** The ID of the set that the list is narrowed to, "" for the default set. */
  readonly set?: string;
  /** The tab of a task's page, none when the address names none; the page then opens on its first. */
  readonly tab?: TaskTab;
  /** The file a task's Code tab shows, by its path in the task's directory; its implementation without one. */
  readonly file?: string;
  /** What a task's History tab selects: a commit, or for a saved task an activation by its ID. */
  readonly commit?: string;
  readonly runId?: string | undefined;
  readonly invocationId?: string | undefined;
  /** The ID of the workflow whose runs the list is narrowed to when the view is opened. */
  readonly workflow?: string;
  /** The status the run list is narrowed to. */
  readonly status?: (typeof filterStatuses)[number];
  readonly show?: "problems" | "failed";
  /** The workflow whose page is open, by its ID, or "new" for a workflow not saved yet. */
  readonly id?: string;
  readonly wfTab?: WorkflowTab;
  /** The connection whose page is open, by its name, or by its ID in the live settings: `connectionAt` finds either. */
  readonly connection?: string;
}

/**
 * The route a hash names: `#tasks` with `/<name>` and `/<tab>`, and a file's path after `/code` or `/<commit>` after
 * `/history`, or with `?set=<ID>`, `#draft`, the workflows, `#connections` with `/<name>`, a screen not built yet such
 * as `#dashboard`, or `#runs` with `/<runId>` and `/<invocationId>`, or narrowed by a query. Each segment is escaped on
 * its own, so a name or an ID cannot reach another segment. A tab a task's page does not have is none, and anything else is the runs view.
 */
export function route(hash: string): Route {
  const parsed = parsedHash(hash);
  if (parsed === undefined) {
    return { view: "runs" };
  }
  const { query } = parsed;
  const [view, first, second, ...rest] = parsed.segments;
  if (view === "tasks") {
    return tasksRoute({ first, second, rest }, query);
  }
  if (view === "workflows") {
    return workflowsRoute(first, second, new URLSearchParams(query));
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

/** The hash of a workflow's page, on one of its tabs. */
export const workflowHash = (id: string, tab?: WorkflowTab) =>
  "#workflows/" + encodeURIComponent(id) + (tab === undefined ? "" : "/" + tab);

/** The hash of a new workflow, starting a task when the ID of one is given. */
export const newWorkflowHash = (taskId?: string) =>
  "#workflows/new" + (taskId === undefined ? "" : "?" + new URLSearchParams({ task: taskId }).toString());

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

/** The hash of a task's Code tab, showing the file at the path `file` in the task, or its implementation without one. */
export const codeHash = (name: string, file?: string) =>
  [taskHash(name), "code", ...(file === undefined ? [] : file.split("/").map(encodeURIComponent))].join("/");

/** The hash of a task's History tab with one of its commits, or an activation, selected. */
export const commitHash = (name: string, commit: string) => taskHash(name) + "/history/" + encodeURIComponent(commit);

/** The hash of a list narrowed to the set with an ID, null for the default set, or of all that is in the list. */
export const setHash = (view: "tasks" | "workflows", setId?: string | null) =>
  "#" + view + (setId === undefined ? "" : "?" + new URLSearchParams({ set: setId ?? "" }).toString());
