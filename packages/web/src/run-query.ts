/** Who started the runs a list shows: anything, anything but tests, only tests, or a person by hand. */
export type StartedBy = "all" | "notest" | "test" | "hand";

/** What a run list is narrowed to: a workflow's ID, a task's name and a status, "" for any, and who started it. */
export interface RunFilters {
  readonly workflow: string;
  readonly task: string;
  readonly status: string;
  readonly startedBy: StartedBy;
}

export const anyRun: RunFilters = { workflow: "", task: "", status: "", startedBy: "all" };

/** The periods the run figures cover, as `GET /runs/stats` names them. */
export type Period = "1h" | "24h" | "7d" | "30d";

/** How many runs one page of a list asks for. */
export const pageSize = 50;

/**
 * The query that narrows runs as `GET /runs` and `GET /runs/stats` read it. "By hand" is a request that is not a
 * test, which the server reads as `origin=request` with `test=false`. Only a list is narrowed by status.
 */
function narrowed(filters: RunFilters, withStatus: boolean) {
  const query = new URLSearchParams();
  if (filters.task) query.set("task", filters.task);
  if (withStatus && filters.status) query.set("status", filters.status);
  if (filters.workflow) query.set("workflow", filters.workflow);
  if (filters.startedBy !== "all") query.set("test", String(filters.startedBy === "test"));
  if (filters.startedBy === "hand") query.set("origin", "request");
  return query;
}

/** The path of one page of a run list: the newest, or the one after `after`, a cursor an earlier page gave. */
export function listPath(filters: RunFilters, after?: string) {
  const query = narrowed(filters, true);
  query.set("limit", String(pageSize));
  if (after !== undefined) query.set("after", after);
  return "/runs?" + query.toString();
}

/** The path of the figures for the runs a list shows, over a period. */
export function statsPath(filters: RunFilters, period: Period) {
  const query = narrowed(filters, false);
  query.set("window", period);
  return "/runs/stats?" + query.toString();
}
