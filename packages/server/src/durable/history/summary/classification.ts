import type { RunMetadata } from "../metadata.js";

/** What a person is told of a run, where the library's own status says too little. */
export const classifiedStatuses = [
  "queued",
  "running",
  "stopping",
  "blocked",
  "succeeded",
  "skipped",
  "failed",
  "cancelled",
  "interrupted",
] as const;

export type ClassifiedStatus = (typeof classifiedStatuses)[number];

/** What is recorded of runs beside their metadata, by run ID. */
export interface RunFacts {
  /** What stopped a cancelled run. It is `deadline` only if that is proven to have ended the run. */
  readonly stops: ReadonlyMap<string, "operator" | "deadline">;
  /** Why a run that succeeded did nothing, on purpose. */
  readonly skips: ReadonlyMap<string, string>;
}

export interface Classification {
  readonly status: ClassifiedStatus;
  /** Why the library shows a failed run as cancelled. */
  readonly cause?: "timeout" | "stopped_unknown";
  /** Present on every skipped run. */
  readonly skipReason?: string;
}

export function classify({ id, status, interruption }: RunMetadata, { stops, skips }: RunFacts): Classification {
  switch (status) {
    case "ENQUEUED":
    case "DELAYED":
      return { status: "queued" };
    case "PENDING":
      return { status: interruption ? "stopping" : "running" };
    case "SUCCESS":
      return classifySuccess(skips.get(id));
    case "ERROR":
    case "MAX_RECOVERY_ATTEMPTS_EXCEEDED":
      return { status: interruption ? "interrupted" : "failed" };
    case "CANCELLED":
      return classifyStop(stops.get(id));
    default:
      return { status: "blocked" };
  }
}

function classifySuccess(skipReason: string | undefined): Classification {
  return skipReason === undefined ? { status: "succeeded" } : { status: "skipped", skipReason };
}

function classifyStop(stop: "operator" | "deadline" | undefined): Classification {
  if (stop === "operator") {
    return { status: "cancelled" };
  }
  // Never worked out from the times: a run can also be stopped by something else after its deadline.
  return { status: "failed", cause: stop === "deadline" ? "timeout" : "stopped_unknown" };
}
