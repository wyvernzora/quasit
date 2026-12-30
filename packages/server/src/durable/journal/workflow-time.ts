import { DBOS } from "@dbos-inc/dbos-sdk";
// Internal, since the library's public ways to ask for either record a step in the run.
import { getCurrentContextStore } from "@dbos-inc/dbos-sdk/internal/context";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";

import { isQueryTimeout, OutsideRunError } from "../library.js";
import { type Reading, readPatiently } from "../patient-read.js";
import { metadataOfRuns } from "../records.js";

/**
 * Epoch milliseconds, the same on every attempt at the run. An operator's resume clears them, and the next claim then
 * counts as the first.
 */
export interface RunTime {
  /** When the run was first taken off the queue. */
  readonly claimedAt: number;
  /** When the library's own timeout of the run passes. */
  readonly capAt: number;
}

export const isWholeMs = (ms: number | undefined): ms is number => Number.isSafeInteger(ms) && Number(ms) >= 0;

/** The time of a run from the deadline that its attempt was given and what is stored of it, which have to agree. */
export function runTimeOf(capAt?: number, storedCapAt?: number, timeoutMs?: number): RunTime {
  // The library cuts a larger deadline down to the largest exact integer, so that one can stand for any.
  const isExact = isWholeMs(capAt) && capAt < Number.MAX_SAFE_INTEGER && capAt === storedCapAt;
  if (!isExact || !isWholeMs(timeoutMs) || timeoutMs > capAt) {
    throw new Error("The library has no exact end of the run's time");
  }
  // The library sets the deadline once, at the first claim, to that moment and the stored timeout together.
  return { claimedAt: capAt - timeoutMs, capAt };
}

/** The time of the run that calls, which must be the one of this ID. It records no step. */
export async function readRunTime(id: string): Promise<RunTime> {
  if (!DBOS.isInWorkflow() || DBOS.workflowID !== id) {
    throw new OutsideRunError("The time of a run is read only by its own run");
  }
  const capAt = getCurrentContextStore()?.deadlineEpochMS;
  const stored = await storedStatus(id);
  return runTimeOf(capAt, stored?.deadlineEpochMS, stored?.timeoutMS);
}

const waiting = { msg: "run waiting for its time", code: "run_time_timeout" };

/** As `readRunTime`, however long the database takes to answer. */
export const awaitRunTime = (id: string, reading: Reading) =>
  readPatiently(id, { read: () => readRunTime(id), isPassing: isQueryTimeout, waiting }, reading);

async function storedStatus(id: string) {
  const database = DBOSExecutor.globalInstance?.systemDatabase;
  const runs = await database?.listWorkflows({ ...metadataOfRuns, workflowIDs: [id] });
  return runs?.[0];
}
