import type { RunSummary } from "@quasit/core";

/** What narrows a list or a count of runs, each as a query gives it, absent when not given. */
export interface RunsAsked {
  readonly task?: string | undefined;
  readonly test?: string | undefined;
  readonly workflow?: string | undefined;
  readonly origin?: string | undefined;
}

/** The runs that what is asked keeps, all of it together. */
export function runsKept({ task, test, workflow, origin }: RunsAsked): (summary: RunSummary) => boolean {
  return summary =>
    (task === undefined || summary.task === task) &&
    (test === undefined || (summary.test === true) === (test === "true")) &&
    (workflow === undefined || summary.workflow?.id === workflow) &&
    (origin === undefined || summary.origin === origin);
}
