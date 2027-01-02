import { codes, QuasitError, ReplayError } from "@quasit/core";

import { RunRefusal } from "../saved/read/refusal.js";
import type { LogEntry } from "../server/log-sink.js";

import { MarkFailed, RunInterrupted } from "./interruption/veto.js";
import { OutsideRunError } from "./library.js";
import { refusalCodes } from "./refusal.js";
import { type SafeCode, safeFailure } from "./safe-failure.js";

const refusalReasons: Partial<Record<SafeCode, string>> = {
  [refusalCodes.tooLarge]: "a record is over its ceiling",
  [refusalCodes.keyMissing]: "the key of a record is not in the ring",
  [refusalCodes.unreadable]: "a record was changed, moved or cut short",
  [refusalCodes.invalid]: "a record does not have the shape of its kind or is nested too deeply",
  [refusalCodes.mismatch]: "a record is of another kind, version or path",
} satisfies Record<(typeof refusalCodes)[keyof typeof refusalCodes], string>;

/**
 * The line for the server's log on an error that ended a run and is not the run's own outcome, which has none. Nothing
 * of the error's own text is in it, except that on a replay, which names only a position, a kind and a path.
 */
export function failureLine(runId: string, error: unknown): LogEntry | undefined {
  // The end of the run's time comes out of a step as a failure without a type.
  if (error instanceof QuasitError || safeFailure(error).code === codes.timeout) {
    return undefined;
  }
  if (error instanceof RunInterrupted) {
    return { level: "warn", msg: "run interrupted", code: error.code, runId, ...shownBy(error) };
  }
  if (error instanceof MarkFailed) {
    const code = "interruption_mark_failed";
    return { level: "error", msg: "run not evaluated", code, runId, ...shownBy(error) };
  }
  if (error instanceof RunRefusal) {
    return preparationLine(runId, error);
  }
  if (error instanceof ReplayError) {
    return { level: "error", msg: "run not repeatable", code: "replay_mismatch", runId, reason: error.message };
  }
  return { level: "error", msg: "run not evaluated", runId, ...causeOf(error) };
}

/** Why the run is interrupted, without the path of the step that shows it. */
const shownBy = ({ found: { reason, position, count } }: RunInterrupted | MarkFailed) => ({ reason, position, count });

/**
 * The line for a run that could not be put together, whatever the error. Its task never began, so none of it is told.
 * That of a run of saved tasks that was refused says what of it is amiss.
 */
export const preparationLine = (runId: string, error: unknown): LogEntry => ({
  level: "error",
  msg: "run not evaluated",
  runId,
  phase: "preparation",
  code: safeFailure(error).code,
  ...(error instanceof RunRefusal && refusedFor(error)),
});

const refusedFor = ({ damage, selector }: RunRefusal) => ({ damage, ...(selector !== undefined && { selector }) });

function causeOf(error: unknown) {
  if (error instanceof OutsideRunError) {
    return { code: "record_outside_run", reason: "a call or a drained report came from outside the run's context" };
  }
  const { code } = safeFailure(error);
  const reason = refusalReasons[code];
  return reason === undefined
    ? { code: "evaluation_failed", reason: "an unexpected error, such as one of the database" }
    : { code, reason };
}
