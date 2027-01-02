import type { ReadRunStatsParams, ReadRunStatsWindow } from "@quasit/api";
import type { ListSavedRunsParams, SavedRun } from "@quasit/api/internal";

/** Who started the runs a list shows: anything, anything but tests, only tests, or a person by hand. */
export type StartedBy = "all" | "notest" | "test" | "hand";

/** What a run list is narrowed to: a workflow's ID, a task's ID and a status, "" for any, and who started it. */
export interface RunFilters {
  readonly workflow: string;
  readonly task: string;
  readonly status: SavedRun["status"] | "";
  readonly startedBy: StartedBy;
}

export const anyRun: RunFilters = { workflow: "", task: "", status: "", startedBy: "all" };

/** The periods the run figures cover, as `GET /runs/stats` names them. */
export type Period = ReadRunStatsWindow;

/** What narrows a list and its figures. "By hand" is a request that is not a test, which the server tells by both. */
const narrowed = ({ task, workflow, startedBy }: RunFilters) => ({
  ...(task && { taskId: task }),
  ...(workflow && { workflow }),
  ...(startedBy !== "all" && { test: startedBy === "test" ? ("true" as const) : ("false" as const) }),
  ...(startedBy === "hand" && { origin: "request" as const }),
});

/** The query of a run list. */
export const listQuery = (filters: RunFilters): ListSavedRunsParams => ({
  ...narrowed(filters),
  ...(filters.status && { status: filters.status }),
});

/** The query of the figures for the runs a list shows, over a period. */
export const statsQuery = (filters: RunFilters, period: Period): ReadRunStatsParams => ({
  ...narrowed(filters),
  window: period,
});

/** One text for each query, to tell whether two reads ask for the same. */
export const queryKey = (query: ListSavedRunsParams | ReadRunStatsParams) => JSON.stringify(query);
