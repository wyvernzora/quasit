import type { RunOrigin } from "@quasit/core";

import { type RunFailureReason, storeRunFailure } from "../../store/notices/events.js";
import type { Queryable } from "../../store/queryable.js";

/** How a run that nothing else called has ended. */
export interface EndedRun {
  readonly runId: string;
  readonly test: boolean;
  /** Undefined if it is not known. */
  readonly origin: RunOrigin | undefined;
  readonly status: "succeeded" | "failed" | "cancelled" | "interrupted";
  /**
   * What is proven to have stopped the run. A request to cancel it that is pending or lost proves nothing, and a
   * cancelled run without a proven stop counts as failed.
   */
  readonly stop?: "operator" | "deadline";
}

/** Store the failure of the run, once however often it is reported, in the caller's transaction. Undefined if none is. */
export async function recordEndedRun(session: Queryable, run: EndedRun) {
  const reason = isReported(run) ? failureReason(run) : undefined;
  return reason && storeRunFailure(session, run.runId, reason);
}

/** A run that handles a failure is not reported, since its own failure would start another. */
function isReported({ test, origin, status, stop }: EndedRun) {
  return !test && origin !== "failure" && !(status === "cancelled" && stop === "operator");
}

function failureReason({ status, stop }: EndedRun): RunFailureReason | undefined {
  if (status === "succeeded") {
    return undefined;
  }
  if (stop === "deadline") {
    return "timeout";
  }
  return status === "cancelled" ? "stopped_unknown" : status;
}
