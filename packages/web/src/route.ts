/**
 * Where the URL's hash points: the editor, the workflows, or the runs with a run and a call of it, or narrowed to a
 * workflow's.
 */
export interface Route {
  readonly view: "runs" | "editor" | "workflows";
  readonly runId?: string | undefined;
  readonly invocationId?: string | undefined;
  /** The ID of the workflow whose runs the list is narrowed to when the view is opened. */
  readonly workflow?: string;
}

/**
 * The route a hash names: `#editor`, `#workflows`, or `#runs` with `/<runId>` and `/<invocationId>`, or with `?workflow=<id>`. Each
 * segment is escaped on its own, so an ID cannot reach another segment. Anything else is the runs view.
 */
export function route(hash: string): Route {
  const [path = "", query] = hash.replace(/^#/, "").split("?", 2);
  let segments: string[];
  try {
    segments = path.split("/").map(decodeURIComponent);
  } catch {
    return { view: "runs" };
  }
  const [view, runId, invocationId] = segments;
  if (view === "editor") return { view: "editor" };
  if (view === "workflows") return { view: "workflows" };
  if (view !== "runs") return { view: "runs" };
  const workflow = new URLSearchParams(query).get("workflow");
  if (!runId) return workflow ? { view: "runs", workflow } : { view: "runs" };
  return { view: "runs", runId, invocationId: invocationId === "" ? undefined : invocationId };
}

/** The hash of a run, or of one call of it. */
export function runHash(runId: string, invocationId?: string) {
  const segments = ["runs", runId, ...(invocationId === undefined ? [] : [invocationId])];
  return "#" + segments.map(encodeURIComponent).join("/");
}

/** The hash of the runs a workflow started. */
export const workflowRunsHash = (id: string) => "#runs?" + new URLSearchParams({ workflow: id }).toString();
