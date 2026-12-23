/** Where the URL's hash points: the editor, or the runs with a run and a call of it. */
export interface Route {
  readonly view: "runs" | "editor";
  readonly runId?: string | undefined;
  readonly invocationId?: string | undefined;
}

/**
 * The route a hash names: `#editor`, or `#runs` with `/<runId>` and `/<invocationId>`. Each segment is escaped on its
 * own, so an ID cannot reach another segment. Anything else is the runs view.
 */
export function route(hash: string): Route {
  let segments: string[];
  try {
    segments = hash.replace(/^#/, "").split("/").map(decodeURIComponent);
  } catch {
    return { view: "runs" };
  }
  const [view, runId, invocationId] = segments;
  if (view === "editor") return { view: "editor" };
  if (view !== "runs" || !runId) return { view: "runs" };
  return { view: "runs", runId, invocationId: invocationId === "" ? undefined : invocationId };
}

/** The hash of a run, or of one call of it. */
export function runHash(runId: string, invocationId?: string) {
  const segments = ["runs", runId, ...(invocationId === undefined ? [] : [invocationId])];
  return "#" + segments.map(encodeURIComponent).join("/");
}
