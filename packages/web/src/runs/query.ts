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

/** How many rows a list shows at first, and how many more each "Show older runs" adds. */
export const pageSize = 50;

// ponytail: one request of up to 500 rows per refresh, the most `GET /runs` answers; cursor paging if lists outgrow it.
/** The most rows a list shows; past it, narrowing the filters shows older runs. */
export const rowCeiling = 500;

/** How many rows a list shows once older runs are asked for, after showing `limit`. */
export const moreRows = (limit: number) => Math.min(limit + pageSize, rowCeiling);

/**
 * The query that narrows runs as `GET /runs` and `GET /runs/stats` read it. "By hand" is a request that is not a
 * test, which the server reads as `origin=request` with `test=false`. Only a list is narrowed by status.
 */
function narrowed(filters: RunFilters, withStatus: boolean) {
  const query = new URLSearchParams();
  if (filters.task) {
    query.set("task", filters.task);
  }
  if (withStatus && filters.status) {
    query.set("status", filters.status);
  }
  if (filters.workflow) {
    query.set("workflow", filters.workflow);
  }
  if (filters.startedBy !== "all") {
    query.set("test", String(filters.startedBy === "test"));
  }
  if (filters.startedBy === "hand") {
    query.set("origin", "request");
  }
  return query;
}

/** The path of a run list's newest `limit` rows. */
export function listPath(filters: RunFilters, limit = pageSize) {
  const query = narrowed(filters, true);
  query.set("limit", String(limit));
  return "/runs?" + query.toString();
}

/** The path of the figures for the runs a list shows, over a period. */
export function statsPath(filters: RunFilters, period: Period) {
  const query = narrowed(filters, false);
  query.set("window", period);
  return "/runs/stats?" + query.toString();
}
