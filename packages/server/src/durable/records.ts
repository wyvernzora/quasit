import { DBOS, type WorkflowStatus } from "@dbos-inc/dbos-sdk";

import { runWorkflowName } from "./workflow.js";

/** Kept with a run where they can be read and filtered without its input or result. */
export type RunAttributes = Readonly<Record<string, string | number | boolean>>;

/** What is known of a run without reading its input or result. */
export interface RunRecord {
  readonly id: string;
  readonly epoch: string | undefined;
  readonly status: string;
  /** How often the run was taken off the queue, the first time included. */
  readonly attempts: number;
  readonly attributes: RunAttributes;
}

export interface RunFilter {
  readonly id?: string;
  /** Runs that have all of these. */
  readonly attributes?: RunAttributes;
}

export async function listRuns({ id, attributes }: RunFilter) {
  const runs = await DBOS.listWorkflows({
    ...metadataOfRuns,
    ...(id !== undefined && { workflowIDs: [id] }),
    ...(attributes && { attributes }),
  });
  return runs.map(runRecord);
}

export async function unfinishedRuns() {
  const runs = await DBOS.listWorkflows({ ...metadataOfRuns, status: ["ENQUEUED", "PENDING"] });
  return runs.map(runRecord);
}

export async function listOtherEpochs(epoch: string) {
  return (await unfinishedRuns()).filter(run => run.epoch !== epoch);
}

const metadataOfRuns = { workflowName: runWorkflowName, loadInput: false, loadOutput: false };

function runRecord(run: WorkflowStatus): RunRecord {
  return {
    id: run.workflowID,
    epoch: run.applicationVersion,
    status: run.status,
    attempts: run.recoveryAttempts ?? 0,
    // Only `start` writes them.
    attributes: (run.attributes ?? {}) as RunAttributes,
  };
}
