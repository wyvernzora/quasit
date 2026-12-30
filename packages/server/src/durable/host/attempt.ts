import { codes, type EvaluationHandle, type JsonObject, QuasitError } from "@quasit/core";

import type { RunClock } from "./clock.js";

/** What holds for one attempt at a run. */
export interface Conditions {
  /** Aborts when the runs close. */
  readonly closing: AbortSignal;
  /** What is left of the run's time. */
  readonly clock: RunClock;
  /** Gets what may go on after the attempt has stopped waiting for it, and ends only once it holds nothing any more. */
  readonly late: Set<Promise<unknown>>;
  /** Rejects in a step of the run when another execution owns it, its time is over or the runs close. */
  readonly checkOwner: () => Promise<void>;
}

export interface Attempting {
  /** Aborts when the runs close. */
  readonly closing: AbortSignal;
  /** Refuses every later record of this attempt. */
  readonly revoke: () => void;
}

/** Ends the attempt with an error that is no outcome of the run, or of the call in which it was met. */
export type Stop = (error: unknown) => void;

/** What holds for an attempt whose tasks have begun. */
export interface Stoppable extends Conditions {
  readonly stop: Stop;
}

const isCancellation = (error: unknown) => error instanceof QuasitError && error.code === codes.cancelled;

/**
 * The output of a run that `evaluate` begins, once its tasks and tools have stopped, however it ended. `stop` ends it
 * with the first error it is given, which a tool cannot do by throwing the error, since the evaluation would keep that
 * as the outcome of its call. A failure of the evaluation's own comes before that error unless it is a cancellation,
 * which is all an evaluation fails with once it was aborted. So an attempt that lost its run can end with an error
 * that is not the library's. The library stores no outcome of such an attempt and follows the one that is stored.
 */
export async function settle(
  evaluate: (signal: AbortSignal, stop: Stop) => EvaluationHandle,
  { closing, revoke }: Attempting,
): Promise<JsonObject> {
  const control = new AbortController();
  const stop = (error: unknown) => {
    // First, since the task hears of the abort at once and another attempt may own the run by now.
    revoke();
    control.abort(error);
  };
  const { result, settled } = evaluate(AbortSignal.any([closing, control.signal]), stop);
  // Until all has stopped nothing waits for the result, which would end the process if it failed meanwhile.
  const failed = result.then(
    () => undefined,
    (error: unknown) => ({ error }),
  );
  await settled;
  revoke();
  const failure = await failed;
  if (failure && !isCancellation(failure.error)) {
    throw failure.error;
  }
  control.signal.throwIfAborted();
  return result;
}
