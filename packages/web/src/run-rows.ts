import type { RunSummary } from "./api.js";

/** Who started a run, in words: the workflow by the name it had then, a test run, or a person by hand. */
export const startedByText = (run: RunSummary) => run.workflow?.name ?? (run.test ? "Test" : "By hand");

/** Whether any of the runs names its commit, which is when a table of them shows the column. */
export const showsCommit = (runs: readonly RunSummary[]) => runs.some(run => run.commit !== undefined);
