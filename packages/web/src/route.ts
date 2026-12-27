/** The tabs of a task's page, the first being the one a page opens on. */
export const taskTabs = ["overview", "code", "runs", "workflows", "history"] as const;

export type TaskTab = (typeof taskTabs)[number];

/** The tabs of a workflow's page, the first being the one a page opens on. */
export const workflowTabs = ["runs", "config", "code"] as const;

export type WorkflowTab = (typeof workflowTabs)[number];

/** The console's screens that have an address and a sidebar entry but are not built yet. */
export const unbuilt = ["dashboard", "notifications", "connections", "settings"] as const;

export type Unbuilt = (typeof unbuilt)[number];

/**
 * Where the URL's hash points: the tasks or one task's page on one of its tabs, the workspace's files, the workflows,
 * the runs with a run and a call of it, or narrowed to a workflow's, or a screen not built yet.
 */
export interface Route {
  readonly view: "runs" | "tasks" | "files" | "workflows" | Unbuilt;
  readonly task?: string;
  /** The set the task list is narrowed to. */
  readonly set?: string;
  readonly tab?: TaskTab;
  /** The commit a task's History tab selects. */
  readonly commit?: string;
  readonly runId?: string | undefined;
  readonly invocationId?: string | undefined;
  /** The ID of the workflow whose runs the list is narrowed to when the view is opened. */
  readonly workflow?: string;
  /** The workflow whose page is open, by its ID, or "new" for a workflow not saved yet. */
  readonly id?: string;
  readonly wfTab?: WorkflowTab;
  /** The folder the workflows list is narrowed to, or a new workflow is filed in; "" is unsorted. */
  readonly folder?: string;
  /** The workflow a new one is a copy of. */
  readonly copy?: string;
}

/**
 * The route a hash names: `#tasks` with `/<name>` and `/<tab>`, and `/<commit>` after `/history`, or with `?set=<set>`, `#files`, the workflows, a screen not built yet such as
 * `#dashboard`, or `#runs` with `/<runId>` and `/<invocationId>`, or with `?workflow=<id>`. Each segment is escaped on its own, so a name or an ID cannot reach
 * another segment. A tab the page does not have is its first, and anything else is the runs view.
 */
export function route(hash: string): Route {
  const [path = "", query] = hash.replace(/^#/, "").split("?", 2);
  let segments: string[];
  try {
    segments = path.split("/").map(decodeURIComponent);
  } catch {
    return { view: "runs" };
  }
  const [view, first, second, third] = segments;
  if (view === "tasks") {
    const set = new URLSearchParams(query).get("set");
    if (!first) return set ? { view: "tasks", set } : { view: "tasks" };
    const tab = taskTabs.find(each => each === second) ?? "overview";
    return { view: "tasks", task: first, tab, ...(tab === "history" && third && { commit: third }) };
  }
  if (view === "files") return { view: "files" };
  if (view === "workflows") return workflowsRoute(first, second, new URLSearchParams(query));
  const screen = unbuilt.find(name => name === view);
  if (screen) return { view: screen };
  if (view !== "runs") return { view: "runs" };
  const workflow = new URLSearchParams(query).get("workflow");
  if (!first) return workflow ? { view: "runs", workflow } : { view: "runs" };
  return { view: "runs", runId: first, invocationId: second === "" ? undefined : second };
}

/**
 * The workflows: the list, with `?folder=` narrowing it, a workflow's page by its ID on one of its tabs, or `new`, with
 * `?folder=` and `?task=` for what the new workflow starts filed under and with, or `?copy=` for the workflow it copies.
 */
function workflowsRoute(first: string | undefined, second: string | undefined, query: URLSearchParams): Route {
  const folder = query.get("folder");
  const filed = folder === null ? {} : { folder };
  if (!first) return { view: "workflows", ...filed };
  if (first !== "new")
    return { view: "workflows", id: first, wfTab: workflowTabs.find(tab => tab === second) ?? "runs" };
  const task = query.get("task");
  const copy = query.get("copy");
  return { view: "workflows", id: "new", ...filed, ...(task && { task }), ...(copy && { copy }) };
}

/** The hash of the workflows list, narrowed to a folder unless it is `undefined`; "" is unsorted. */
export const folderHash = (folder?: string) =>
  folder === undefined ? "#workflows" : "#workflows?" + new URLSearchParams({ folder }).toString();

/** The hash of a workflow's page, on one of its tabs. */
export const workflowHash = (id: string, tab?: WorkflowTab) =>
  "#workflows/" + encodeURIComponent(id) + (tab === undefined ? "" : "/" + tab);

/** The hash of a new workflow, filed in a folder and starting a task when they are given. */
export function newWorkflowHash(folder?: string, task?: string) {
  const query = new URLSearchParams({ ...(folder !== undefined && { folder }), ...(task !== undefined && { task }) });
  return "#workflows/new" + (query.size ? "?" + query.toString() : "");
}

/** The hash of a new workflow that copies the one with `id`. */
export const copyHash = (id: string) => "#workflows/new?" + new URLSearchParams({ copy: id }).toString();

/** The hash of a run, or of one call of it. */
export function runHash(runId: string, invocationId?: string) {
  const segments = ["runs", runId, ...(invocationId === undefined ? [] : [invocationId])];
  return "#" + segments.map(encodeURIComponent).join("/");
}

/** The hash of a task's page. */
export const taskHash = (name: string) => "#tasks/" + encodeURIComponent(name);

/** The hash of a task's History tab with one of its commits selected. */
export const commitHash = (name: string, commit: string) => taskHash(name) + "/history/" + encodeURIComponent(commit);

/** The hash of the task list narrowed to a set, or of all tasks for "". */
export const setHash = (set: string) => (set === "" ? "#tasks" : "#tasks?" + new URLSearchParams({ set }).toString());
