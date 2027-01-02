import type { RunSummary } from "@quasit/core";

/** What narrows a list or a count of runs, each as a query gives it, absent when not given. */
export interface RunsAsked {
  readonly task?: string | undefined;
  readonly taskId?: string | undefined;
  readonly test?: string | undefined;
  readonly automation?: string | undefined;
  readonly origin?: string | undefined;
}

/** A run as a filter reads it. Only a run of saved tasks has the ID of its task. */
export interface FilteredRun extends RunSummary {
  readonly taskId?: string;
}

/** The runs that what is asked keeps, all of it together. */
export function runsKept(asked: RunsAsked): (summary: FilteredRun) => boolean {
  const { test, automation } = asked;
  return summary =>
    (["task", "taskId", "origin"] as const).every(key => asked[key] === undefined || summary[key] === asked[key]) &&
    (test === undefined || (summary.test === true) === (test === "true")) &&
    (automation === undefined || summary.workflow?.id === automation);
}
