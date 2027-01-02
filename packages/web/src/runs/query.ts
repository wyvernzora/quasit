import type { ReadRunStatsWindow } from "@quasit/api";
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

/** A period that a chart of runs covers. */
export type Period = ReadRunStatsWindow;

/** The query of a run list. "By hand" is a request that is not a test, which the server tells by both. */
export const listQuery = ({ task, workflow, status, startedBy }: RunFilters): ListSavedRunsParams => ({
  ...(task && { taskId: task }),
  ...(workflow && { workflow }),
  ...(startedBy !== "all" && { test: startedBy === "test" ? ("true" as const) : ("false" as const) }),
  ...(startedBy === "hand" && { origin: "request" as const }),
  ...(status && { status }),
});

/** One text for each query, to tell whether two reads ask for the same. */
export const queryKey = (query: ListSavedRunsParams) => JSON.stringify(query);
