import { addAbortListener } from "node:events";

import { DBOS } from "@dbos-inc/dbos-sdk";

import { unlessAborted } from "../cancellation/gate.js";

export interface StepStops {
  /** Called with the library's own reason when it stops the step, as the run was cancelled. */
  readonly stop: (reason: unknown) => void;
  /** Aborts once the attempt may record nothing any more, by an error that the library stores nowhere. */
  readonly revoked: AbortSignal;
}

/**
 * Do the work of the step that calls, and tell when the library stops it meanwhile. The library only tells by a signal
 * of the step itself. The work is not begun if that has aborted already.
 *
 * It settles with the work, or as soon as the attempt is revoked, since what is then still to come is never recorded.
 * Nothing listens to the signal after that, and the library no longer asks whether the run was cancelled.
 */
export async function untilStopped<Result>({ stop, revoked }: StepStops, work: () => Promise<Result>): Promise<Result> {
  const cancelSignal = DBOS.stepStatus?.cancelSignal;
  if (cancelSignal?.aborted) {
    stop(cancelSignal.reason);
    throw cancelSignal.reason;
  }
  revoked.throwIfAborted();
  const listener =
    cancelSignal &&
    addAbortListener(cancelSignal, () => {
      stop(cancelSignal.reason);
    });
  try {
    return await unlessAborted(revoked, work());
  } finally {
    listener?.[Symbol.dispose]();
  }
}
