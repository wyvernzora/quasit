import type { RunOrigin, RunOutcome, RunSummary } from "@quasit/core";

/** A row of `quasit_runs`, as every query that reads a run selects it. */
export interface RunRow {
  run_id: string;
  task: string;
  started_at: number;
  outcome: RunOutcome | null;
  ended_at: number | null;
  interrupted: boolean;
  commit: string | null;
  test: boolean;
  overlay_digest: string | null;
  workflow_id: string | null;
  workflow_name: string | null;
  origin: RunOrigin | null;
  failed_run: string | null;
}

export const columns =
  "run_id, task, started_at, outcome, ended_at, interrupted, commit, test, overlay_digest, workflow_id, workflow_name, " +
  "origin, failed_run";

export function summary(row: RunRow): RunSummary {
  const { run_id, task, started_at, outcome, ended_at, interrupted, commit, test } = row;
  const status = outcome ?? (interrupted ? "interrupted" : "running");
  return {
    runId: run_id,
    task,
    startedAt: started_at,
    status,
    ...(ended_at !== null && { endedAt: ended_at }),
    ...(commit !== null && { commit }),
    ...(test && { test }),
    ...provenance(row),
  };
}

/** What the run's tasks were read under, what started it and the failure it reports, each when the row has one. */
function provenance(row: RunRow) {
  const { overlay_digest, workflow_id, workflow_name, origin, failed_run } = row;
  return {
    ...(overlay_digest !== null && { overlayDigest: overlay_digest }),
    ...(workflow_id !== null && workflow_name !== null && { workflow: { id: workflow_id, name: workflow_name } }),
    ...(origin !== null && { origin }),
    ...(failed_run !== null && { failedRun: failed_run }),
  };
}
