import type { RunSummary } from "./run-trace.js";

/** A reader can yield a full trace wherever a summary is expected. Keep payloads out of listings. */
export function runSummary({ runId, task, startedAt, status, commit, test }: RunSummary): RunSummary {
  return { runId, task, startedAt, status, ...(commit !== undefined && { commit }), ...(test === true && { test }) };
}
