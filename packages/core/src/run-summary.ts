import type { RunSummary } from "./run-trace.js";

/** A reader can yield a full trace wherever a summary is expected. Keep payloads out of listings. */
export function runSummary(summary: RunSummary): RunSummary {
  const { runId, task, startedAt, status, endedAt, commit, test, overlayDigest, workflow, origin, failedRun } = summary;
  return {
    runId,
    task,
    startedAt,
    status,
    ...(endedAt !== undefined && { endedAt }),
    ...(commit !== undefined && { commit }),
    ...(test === true && { test }),
    ...(overlayDigest !== undefined && { overlayDigest }),
    ...(workflow !== undefined && { workflow: { id: workflow.id, name: workflow.name } }),
    ...(origin !== undefined && { origin }),
    ...(failedRun !== undefined && { failedRun }),
  };
}
