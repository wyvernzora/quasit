import type { RunOrigin } from "@quasit/core";

import type { Classification } from "../../durable/history/summary/classification.js";
import { type RunFailureReason, storeRunFailure } from "../../store/notices/events.js";
import type { Queryable } from "../../store/queryable.js";

/** How a run that nothing else called has ended. */
export interface EndedRun {
  readonly runId: string;
  readonly test: boolean;
  /** Undefined if it is not known. */
  readonly origin: RunOrigin | undefined;
  readonly classification: Classification;
}

/** Store the failure of the run, once however often it is reported, in the caller's transaction. Undefined if none is. */
export async function recordEndedRun(session: Queryable, { runId, test, origin, classification }: EndedRun) {
  // A run that handles a failure is not reported, since its own failure would start another.
  const isReported = !test && origin !== "failure";
  const reason = isReported ? failureReason(classification) : undefined;
  return reason && storeRunFailure(session, runId, reason);
}

/** Nothing for a run that an operator is proven to have stopped, which is `cancelled`, or that has not ended. */
function failureReason({ status, cause }: Classification): RunFailureReason | undefined {
  if (status === "failed") {
    return cause ?? "failed";
  }
  return status === "interrupted" ? "interrupted" : undefined;
}
