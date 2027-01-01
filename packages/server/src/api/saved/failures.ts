import type { SavedFailure } from "@quasit/api/internal";
import { codes, QuasitError } from "@quasit/core";

import { BodyRefusal, type BodyRefusalReason } from "../../saved/input/refusal.js";
import { UnknownCommitError } from "../../store/lock/decision.js";

import { FormRefusal } from "./request.js";

/** Why an operation is refused, in the words of the services. */
type Refusal = BodyRefusalReason | "unknown" | "stale" | "selection_too_large" | "unauthorized";

/** What is answered for each reason that a service gives. */
export const failures = {
  too_large: { code: "limit", reason: "too_large" },
  too_deep: { code: "limit", reason: "too_deep" },
  too_many_values: { code: "limit", reason: "too_many_values" },
  repeated_name: { code: "invalid", reason: "repeated_name" },
  malformed: { code: "invalid", reason: "malformed" },
  unsupported_encoding: { code: "unsupported_media_type" },
  aborted: { code: "invalid", reason: "aborted" },
  busy: { code: "busy" },
  unauthorized: { code: "forbidden" },
  unknown: { code: "not_found" },
  stale: { code: "conflict", reason: "stale" },
  selection_too_large: { code: "rejected", reason: "selection_too_large" },
} as const satisfies Record<Refusal, SavedFailure>;

/** The codes of what fails below the services, where trying again later can help. Any other is no fault of the caller. */
const passing: Partial<Record<QuasitError["code"], SavedFailure>> = {
  [codes.unavailable]: { code: "unavailable" },
  [codes.closed]: { code: "unavailable" },
  [codes.timeout]: { code: "timeout" },
  [codes.busy]: failures.busy,
  /** The caller stopped waiting. */
  [codes.cancelled]: failures.aborted,
};

/** What is answered for something that was thrown. Nothing that it says is told. */
export function failureOf(error: unknown): SavedFailure {
  if (error instanceof BodyRefusal) {
    return failures[error.reason];
  }
  if (error instanceof FormRefusal) {
    return { ...failures[error.reason], ...(error.pointer && { pointer: error.pointer }) };
  }
  if (error instanceof UnknownCommitError) {
    return { code: "unavailable" };
  }
  const passed = error instanceof QuasitError ? passing[error.code] : undefined;
  return passed ?? { code: "internal" };
}
