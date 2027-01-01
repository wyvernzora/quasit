import { addAbortListener } from "node:events";

import { codes, type EvaluationHandle, type JsonObject, QuasitError } from "@quasit/core";

import type { PrivateOperations } from "../private/operations.js";
import type { Fence } from "../cancellation/attempts.js";
import type { Park } from "../workflow.js";

import type { RunClock } from "./clock.js";

/** What holds for one attempt at a run. */
export interface Conditions {
  /** Aborts when the runs close. */
  readonly closing: AbortSignal;
  /** What is left of the run's time. */
  readonly clock: RunClock;
  /** Gets what may go on after the attempt has stopped waiting for it, and ends only once it holds nothing any more. */
  readonly late: Set<Promise<unknown>>;
  /**
   * Rejects in a step of the run when another execution owns it, somebody asked for it to be cancelled or its time is
   * over. It ends with the signal of the call or the discovery that it is for, and asks nothing after that.
   */
  readonly checkOwner: (signal: AbortSignal) => Promise<void>;
  /** Leaves the run pending for the next launch. Called once nothing of the attempt can still act. */
  readonly park: Park;
  /** What each action of the attempt has to pass. */
  readonly fence: Fence;
  /** Aborts when it is decided what comes of a request to cancel the run, or when the library stops a step of it. */
  readonly stopping: AbortSignal;
}

export interface Attempting {
  /** Aborts when the runs close. */
  readonly closing: AbortSignal;
  /** As `stop`, with the reason of this, for what stops the run from outside of its tasks. */
  readonly stopping: AbortSignal;
  /** Refuses every later record of this attempt. */
  readonly revoke: () => void;
}

/**
 * Ends the attempt with an error that is no outcome of the run, or of the call in which it was met. A `timeout` it
 * ignores: the evaluation has the run's clock and says itself how the run ended.
 */
export type Stop = (error: unknown) => void;

/** What holds for an attempt whose tasks have begun. */
export interface Stoppable extends Conditions {
  readonly stop: Stop;
  /** The private state of this evaluation, which the calls of a test run act on. */
  readonly operations: Pick<PrivateOperations, "apply">;
  /** Gets the path of each call as its request is handed over to be sent. */
  readonly handedOff: Set<string>;
}

const hasCode = (error: unknown, code: QuasitError["code"]) => error instanceof QuasitError && error.code === code;

/**
 * The output of a run that `evaluate` begins, once its tasks and tools have stopped, however it ended. `stop` ends it
 * with the first error it is given that is no `timeout`, which a tool cannot do by throwing the error, since the
 * evaluation would keep that as the outcome of its call. A failure of the evaluation's own comes before that error
 * unless it is a cancellation, which is all an evaluation fails with once it was aborted. So an attempt that lost its
 * run can end with an error that is not the library's. The library stores no outcome of such an attempt and follows the
 * one that is stored.
 *
 * The end of the run's time stops nothing here. The evaluation has the same clock and ends a root that still goes on
 * then, but only its result says what that came to: the root may have ended before, and its close may not be what the
 * journal holds. To abort it would leave that unknown.
 */
export async function settle(
  evaluate: (signal: AbortSignal, stop: Stop) => Pick<EvaluationHandle, "result" | "settled">,
  { closing, stopping, revoke }: Attempting,
): Promise<JsonObject> {
  const control = new AbortController();
  const stop = (error: unknown) => {
    if (hasCode(error, codes.timeout)) {
      return;
    }
    // First, since the task hears of the abort at once and another attempt may own the run by now.
    revoke();
    control.abort(error);
  };
  if (stopping.aborted) {
    stop(stopping.reason);
  }
  const listener = addAbortListener(stopping, () => {
    stop(stopping.reason);
  });
  const { result, settled } = evaluate(AbortSignal.any([closing, control.signal]), stop);
  // Until all has stopped nothing waits for the result, which would end the process if it failed meanwhile.
  const failed = result.then(
    () => undefined,
    (error: unknown) => ({ error }),
  );
  await settled;
  listener[Symbol.dispose]();
  revoke();
  const failure = await failed;
  if (failure && !hasCode(failure.error, codes.cancelled)) {
    throw failure.error;
  }
  control.signal.throwIfAborted();
  const output = await result;
  // Core hears of a close no more once the root is closed, and the run is left as any other that the close met.
  closing.throwIfAborted();
  return output;
}
