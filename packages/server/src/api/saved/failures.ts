import type { SavedFailure } from "@quasit/api/internal";
import { codes, QuasitError } from "@quasit/core";

import type { CheckFailure } from "../../saved/check/result.js";
import type { SelectionRefusal } from "../../saved/check/selection/decisions.js";
import { SaveRefusal, type SaveRefusalReason } from "../../saved/commands/refusal.js";
import { BodyRefusal, type BodyRefusalReason } from "../../saved/input/refusal.js";
import type { SaveRejection } from "../../saved/save/outcome.js";
import type { Hindrance } from "../../saved/start/admit.js";
import { StartRefusal, type StartRefusalReason } from "../../saved/start/command/refusal.js";
import { UnknownCommitError } from "../../store/lock/decision.js";

import { FormRefusal } from "./request.js";

/** Why an operation is refused, in the words of the services. */
type Refusal =
  | BodyRefusalReason
  | SaveRefusalReason
  | SaveRejection
  /** The draft, or what was read of it, is another by now. */
  | "stale"
  | "unknown"
  /** An edit that does not fit, which reading again does not help. */
  | "oneMatch"
  | "textBytes"
  | "selection_too_large"
  | Extract<SelectionRefusal, { readonly state: "refused" }>["reason"]
  | `check_${CheckFailure}`
  | StartRefusalReason
  | `start_${Hindrance}`;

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
  duplicate: { code: "invalid", reason: "duplicate" },
  contradictory: { code: "invalid", reason: "contradictory" },
  unlisted: { code: "invalid", reason: "unlisted" },
  unconfirmed: { code: "invalid", reason: "unconfirmed" },
  inexact_number: { code: "invalid", reason: "inexact_number" },
  unknown_task: { code: "rejected", reason: "unknown_task" },
  ownerless: { code: "rejected", reason: "ownerless" },
  reserved_name: { code: "rejected", reason: "reserved_name" },
  installation: { code: "conflict", reason: "installation" },
  restoreEpoch: { code: "conflict", reason: "restore_epoch" },
  /** The ID of the request is of another command. */
  conflict: { code: "conflict", reason: "reused" },
  expired: { code: "expired" },
  /** The ID of the request is no one that the server gave a window for. */
  invalid: { code: "invalid", reason: "malformed", pointer: "/requestId" },
  unauthorized: { code: "forbidden" },
  unknown: { code: "not_found" },
  stale: { code: "conflict", reason: "stale" },
  oneMatch: { code: "conflict", reason: "not_one_match" },
  textBytes: { code: "rejected", reason: "text_too_large" },
  selection_too_large: { code: "rejected", reason: "selection_too_large" },
  /** The snapshot does not have the task or the case to test. */
  "unknown member": { code: "not_found" },
  check_busy: { code: "busy" },
  check_timeout: { code: "timeout" },
  check_unsupported_abi: { code: "unavailable" },
  check_failed: { code: "unavailable" },
  check_out_of_memory: { code: "unavailable" },
  check_exited: { code: "unavailable" },
  check_malformed_answer: { code: "unavailable" },
  check_closed: { code: "unavailable" },
  check_context_changed: { code: "conflict", reason: "stale" },
  check_record_too_large: { code: "rejected", reason: "selection_too_large" },
  check_selection_too_large: { code: "rejected", reason: "selection_too_large" },
  check_report_too_large: { code: "rejected", reason: "report_too_large" },
  check_damaged_record: { code: "internal" },
  start_changed: { code: "unavailable" },
  start_closed: { code: "unavailable" },
  start_busy: { code: "conflict", reason: "workflow_busy" },
  start_full: { code: "busy" },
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
  if (error instanceof FormRefusal || error instanceof SaveRefusal || error instanceof StartRefusal) {
    return { ...failures[error.reason], ...(error.pointer && { pointer: error.pointer }) };
  }
  if (error instanceof UnknownCommitError) {
    return { code: "unavailable" };
  }
  const passed = error instanceof QuasitError ? passing[error.code] : undefined;
  return passed ?? { code: "internal" };
}
