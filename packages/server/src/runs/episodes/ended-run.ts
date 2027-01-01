import type { RunOrigin } from "@quasit/core";

import type { Classification } from "../../durable/history/summary/classification.js";
import type { SafeCode } from "../../durable/safe-failure.js";
import { type RunFacts, type RunFailureReason, storeRunFailure } from "../../store/notices/events.js";
import type { Queryable } from "../../store/queryable.js";

/** How a run that nothing else called has ended, with what it was admitted as. */
export interface EndedRun extends RunFacts {
  readonly runId: string;
  readonly test: boolean;
  /** Undefined if it is not known. */
  readonly origin: RunOrigin | undefined;
  readonly classification: Classification;
  /** What a run that failed by itself ended with. It is left out where nobody has read it. */
  readonly code?: SafeCode;
}

/** Store the failure of the run, once however often it is reported, in the caller's transaction. Undefined if none is. */
export async function recordEndedRun(
  session: Queryable,
  { runId, test, origin, classification, code, ...facts }: EndedRun,
) {
  // A run that handles a failure is not reported, since its own failure would start another.
  const isReported = !test && origin !== "failure";
  const reason = isReported ? failureReason(classification, code) : undefined;
  return reason && storeRunFailure(session, runId, reason, facts);
}

/** Nothing for a run that an operator is proven to have stopped, which is `cancelled`, or that has not ended. */
function failureReason(
  { status, cause }: Classification,
  code: SafeCode | undefined,
): SafeCode | RunFailureReason | undefined {
  if (status === "failed") {
    return cause ?? code ?? "failed";
  }
  return status === "interrupted" ? "interrupted" : undefined;
}
