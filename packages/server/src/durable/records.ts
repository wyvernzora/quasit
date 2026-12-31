import type { DBOS, WorkflowStatus } from "@dbos-inc/dbos-sdk";

import { applicationName } from "./library.js";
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

/** What the launched library and its client, which needs no launch, have in common. */
export type RunLibrary = Pick<typeof DBOS, "listWorkflows" | "cancelWorkflow">;

export async function listRuns(library: RunLibrary, { id, attributes }: RunFilter) {
  const runs = await library.listWorkflows({
    ...metadataOfRuns,
    ...(id !== undefined && { workflowIDs: [id] }),
    ...(attributes && { attributes }),
  });
  return runs.map(runRecord);
}

export async function unfinishedRuns(library: RunLibrary) {
  const runs = await library.listWorkflows({ ...metadataOfRuns, status: ["ENQUEUED", "PENDING"] });
  return runs.map(runRecord);
}

export async function listOtherEpochs(library: RunLibrary, epoch: string) {
  return (await unfinishedRuns(library)).filter(run => run.epoch !== epoch);
}

export async function cancelRun(library: RunLibrary, id: string) {
  const [run] = await listRuns(library, { id });
  if (!run) {
    // The library would also cancel a workflow that is not a run of this application.
    return undefined;
  }
  await library.cancelWorkflow(id);
  return (await listRuns(library, { id }))[0];
}

// Named, because the library reads a workflow by its ID in every application otherwise.
export const metadataOfRuns = { applicationName, workflowName: runWorkflowName, loadInput: false, loadOutput: false };

export function runRecord(run: WorkflowStatus): RunRecord {
  return {
    id: run.workflowID,
    epoch: run.applicationVersion,
    status: run.status,
    attempts: run.recoveryAttempts ?? 0,
    // Only `start` writes them.
    attributes: (run.attributes ?? {}) as RunAttributes,
  };
}
