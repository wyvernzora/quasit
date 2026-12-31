import { readCancellations } from "../../store/cancellation/store.js";
import type { Queryable } from "../../store/queryable.js";

export class CancellationRequestedError extends Error {
  override name = "CancellationRequestedError";
}

/**
 * Fail if anybody asked for the run to be cancelled, whatever came of that, or if it cannot be told. For right before
 * an action of the run, since the pass over the pending requests may not have come to this one. A request can follow at
 * once, unless `db` is in a transaction that holds the run.
 */
export async function refuseRequested(db: Queryable, runId: string) {
  if ((await readCancellations(db, [runId])).size > 0) {
    throw new CancellationRequestedError("The run was asked to be cancelled");
  }
}
