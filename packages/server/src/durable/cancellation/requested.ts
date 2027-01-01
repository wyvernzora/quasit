import { type CancellationIntent, readCancellations } from "../../store/cancellation/store.js";
import type { Queryable } from "../../store/queryable.js";

export class CancellationRequestedError extends Error {
  override name = "CancellationRequestedError";
}

/**
 * The request to cancel the run, if anybody made one. A failure of the database has no code here, only the error of the
 * query as its cause, since it is no outcome of the run.
 */
export async function requestFor(db: Queryable, runId: string): Promise<CancellationIntent | undefined> {
  try {
    return (await readCancellations(db, [runId])).get(runId);
  } catch (error) {
    throw new Error("It could not be read whether the run is to be cancelled", { cause: error });
  }
}

/**
 * Fail if anybody asked for the run to be cancelled, whatever came of that, or if it cannot be told. For right before
 * an action of the run, since the pass over the pending requests may not have come to this one. A request can follow at
 * once, unless `db` is in a transaction that holds the run.
 */
export async function refuseRequested(db: Queryable, runId: string) {
  if (await requestFor(db, runId)) {
    throw new CancellationRequestedError("The run was asked to be cancelled");
  }
}
