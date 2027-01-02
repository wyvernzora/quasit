import type { SavedFailure } from "@quasit/api/internal";
import { codes, QuasitError } from "@quasit/core";

import type { TraceFailure } from "../../durable/history/inspect/read.js";
import { OperationRefusal, type OperationRefusalReason } from "../../saved/activate/command/refusal.js";
import type { CheckFailure } from "../../saved/check/result.js";
import type { SelectionRefusal } from "../../saved/check/selection/decisions.js";
import { SaveRefusal, type SaveRefusalReason } from "../../saved/commands/refusal.js";
import { BodyRefusal, type BodyRefusalReason } from "../../saved/input/refusal.js";
import type { Unreserved } from "../../saved/polls/reserve.js";
import type { CursorOutcome } from "../../saved/polls/choice/outcome.js";
import type { PublicationOutcome } from "../../saved/publish/select.js";
import type { AcknowledgementOutcome } from "../../saved/review/acknowledge.js";
import type { Conflict } from "../../saved/review/basis.js";
import type { Examination } from "../../saved/review/examine.js";
import type { OpeningOutcome } from "../../saved/review/opened.js";
import { ReviewRefusal, type ReviewRefusalReason } from "../../saved/review/refusal.js";
import type { SaveRejection } from "../../saved/save/outcome.js";
import type { Hindrance } from "../../saved/start/admit.js";
import { StartRefusal, type StartRefusalReason } from "../../saved/start/command/refusal.js";
import { UnknownCommitError } from "../../store/lock/decision.js";

import { FormRefusal } from "./request.js";

type ReasonOf<Outcome> =
  Extract<Outcome, { readonly state: "refused" }> extends { readonly reason: infer Reason } ? Reason : never;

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
  /** More than are counted for one answer. */
  | "too_many_runs"
  | Extract<SelectionRefusal, { readonly state: "refused" }>["reason"]
  | `check_${CheckFailure}`
  /** What a check goes by that is part of a review or of a change of the settings. Another one goes by what is so then. */
  | "changed_meanwhile"
  | `run_${TraceFailure["failure"]}`
  | StartRefusalReason
  | `start_${Hindrance}`
  | `poll_${ReasonOf<Unreserved> | "unconfirmed"}`
  | ReviewRefusalReason
  | ReasonOf<OpeningOutcome>
  | ReasonOf<Examination>
  | ReasonOf<AcknowledgementOutcome>
  | ReasonOf<PublicationOutcome>
  | ReasonOf<CursorOutcome>
  | OperationRefusalReason;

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
  used_id: { code: "rejected", reason: "used_id" },
  unknown_task: { code: "rejected", reason: "unknown_task" },
  unknown_set: { code: "rejected", reason: "unknown_set" },
  set_not_empty: { code: "rejected", reason: "set_not_empty" },
  ownerless: { code: "rejected", reason: "ownerless" },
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
  too_many_runs: { code: "rejected", reason: "too_many_runs" },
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
  /** The next three are told alike, so that nobody learns of a run that they may not see. */
  run_denied: { code: "not_found" },
  run_missing_status: { code: "not_found" },
  run_wrong_scope: { code: "not_found" },
  run_busy: { code: "busy" },
  run_unavailable: { code: "unavailable" },
  run_damaged: { code: "internal", reason: "damaged_run" },
  start_changed: { code: "unavailable" },
  start_closed: { code: "unavailable" },
  start_busy: { code: "conflict", reason: "automation_busy" },
  start_full: { code: "busy" },
  poll_unknown: { code: "not_found" },
  poll_stale: { code: "conflict", reason: "stale" },
  /** Only a timer is refused so. */
  poll_disabled: { code: "conflict", reason: "automation_unavailable" },
  poll_unavailable: { code: "conflict", reason: "automation_unavailable" },
  poll_busy: { code: "conflict", reason: "automation_busy" },
  poll_unconfirmed: { code: "conflict", reason: "cursor_unconfirmed" },
  /** The server is closing. */
  poll_stopped: { code: "unavailable" },
  changed_meanwhile: { code: "unavailable" },
  message_too_long: { code: "invalid", reason: "message_too_long" },
  unknown_target: { code: "not_found", reason: "unknown_target" },
  unknown_case: { code: "not_found", reason: "unknown_case" },
  nothing_changed: { code: "conflict", reason: "nothing_changed" },
  not_found: { code: "not_found" },
  unfinished: { code: "conflict", reason: "unfinished" },
  unknown_item: { code: "rejected", reason: "unknown_item" },
  unproven: { code: "rejected", reason: "unproven" },
  clear_required: { code: "rejected", reason: "clear_required" },
  unattested: { code: "rejected", reason: "unattested" },
  secret_name: { code: "invalid", reason: "secret_name" },
  secret_value: { code: "invalid", reason: "secret_value" },
} as const satisfies Record<Refusal, SavedFailure>;

/** What is answered where a check that is part of an operation told nothing, so that the same request can come again. */
export const uncheckedFailure = (reason: CheckFailure = "failed"): SavedFailure =>
  reason === "context_changed" ? failures.changed_meanwhile : failures[`check_${reason}`];

/** What is answered where a review no longer allows what it was made for, or does not yet. */
export const reviewConflicts = {
  operation: { code: "conflict", reason: "operation" },
  actor: { code: "conflict", reason: "actor" },
  installation: failures.installation,
  restoreEpoch: failures.restoreEpoch,
  live: { code: "conflict", reason: "live" },
  target: { code: "conflict", reason: "target" },
  context: { code: "conflict", reason: "context" },
  candidate: { code: "conflict", reason: "candidate" },
  expired: { code: "conflict", reason: "review_expired" },
  validation: { code: "conflict", reason: "validation" },
  "case proof": { code: "conflict", reason: "case_proof" },
  acknowledgement: { code: "conflict", reason: "acknowledgement" },
  "missing stamp": { code: "conflict", reason: "missing_stamp" },
  edited: { code: "conflict", reason: "edited" },
  replaced: { code: "conflict", reason: "replaced" },
} as const satisfies Record<Conflict, SavedFailure>;

/** The codes of what fails below the services, where trying again later can help. Any other is no fault of the caller. */
const passing: Partial<Record<QuasitError["code"], SavedFailure>> = {
  [codes.unavailable]: { code: "unavailable" },
  [codes.closed]: { code: "unavailable" },
  [codes.timeout]: { code: "timeout" },
  [codes.busy]: failures.busy,
  /** The caller stopped waiting. */
  [codes.cancelled]: failures.aborted,
};

const isPointed = (error: unknown) =>
  error instanceof FormRefusal ||
  error instanceof SaveRefusal ||
  error instanceof StartRefusal ||
  error instanceof ReviewRefusal ||
  error instanceof OperationRefusal;

/** What is answered for something that was thrown. Nothing that it says is told. */
export function failureOf(error: unknown): SavedFailure {
  if (error instanceof BodyRefusal) {
    return failures[error.reason];
  }
  if (isPointed(error)) {
    return { ...failures[error.reason], ...(error.pointer && { pointer: error.pointer }) };
  }
  if (error instanceof UnknownCommitError) {
    return { code: "unavailable" };
  }
  const passed = error instanceof QuasitError ? passing[error.code] : undefined;
  return passed ?? { code: "internal" };
}
