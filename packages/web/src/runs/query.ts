import type { ListRunsParams, ReadRunStatsParams, ReadRunStatsWindow, RunStatus } from "@quasit/api";

/** Who started the runs a list shows: anything, anything but tests, only tests, or a person by hand. */
export type StartedBy = "all" | "notest" | "test" | "hand";

/** What a run list is narrowed to: a workflow's ID, a task's name and a status, "" for any, and who started it. */
export interface RunFilters {
  readonly workflow: string;
  readonly task: string;
  readonly status: RunStatus | "";
  readonly startedBy: StartedBy;
}

export const anyRun: RunFilters = { workflow: "", task: "", status: "", startedBy: "all" };

/** The periods the run figures cover, as `GET /runs/stats` names them. */
export type Period = ReadRunStatsWindow;

/** How many rows a list shows at first, and how many more each "Show older runs" adds. */
export const pageSize = 50;

// ponytail: one request of up to 500 rows per refresh, the most `GET /runs` answers; cursor paging if lists outgrow it.
/** The most rows a list shows; past it, narrowing the filters shows older runs. */
export const rowCeiling = 500;

/** How many rows a list shows once older runs are asked for, after showing `limit`. */
export const moreRows = (limit: number) => Math.min(limit + pageSize, rowCeiling);

/**
 * What narrows runs as `GET /runs` and `GET /runs/stats` read it. "By hand" is a request that is not a test, which the
 * server reads as `origin=request` with `test=false`. Only a list is narrowed by status.
 */
const narrowed = ({ task, status, workflow, startedBy }: RunFilters, withStatus: boolean): ListRunsParams => ({
  ...(task && { task }),
  ...(withStatus && status && { status }),
  ...(workflow && { workflow }),
  ...(startedBy !== "all" && { test: startedBy === "test" ? "true" : "false" }),
  ...(startedBy === "hand" && { origin: "request" }),
});

/** The query of a run list's newest `limit` rows. */
export const listQuery = (filters: RunFilters, limit = pageSize): ListRunsParams => ({
  ...narrowed(filters, true),
  limit,
});

/** The query of the figures for the runs a list shows, over a period. */
export const statsQuery = (filters: RunFilters, period: Period): ReadRunStatsParams => ({
  ...narrowed(filters, false),
  window: period,
});

/** One text for each query, to tell whether two reads ask for the same. */
export const queryKey = (query: ListRunsParams | ReadRunStatsParams) => JSON.stringify(query);
