import { unlessAborted } from "../cancellation/gate.js";
import { stopsRun } from "../library.js";

import { refuseOver, type RunClock, timeOver } from "./clock.js";

/**
 * Wait for the check no longer than until the run's time is over, for which this throws a `timeout`, or until `signal`
 * aborts, which is that of whatever the check is for. `ended` tells the check of both, after which it is to ask nothing
 * more. A query that is under way cannot be ended, and what it says after that changes nothing.
 */
export async function checkInTime(
  check: (ended: AbortSignal) => Promise<void>,
  { clock, signal }: { readonly clock: RunClock; readonly signal: AbortSignal },
) {
  refuseOver(clock);
  const over = new AbortController();
  const ended = AbortSignal.any([signal, over.signal]);
  ended.throwIfAborted();
  const callOff = clock.onEnd(() => {
    over.abort(timeOver());
  });
  try {
    await unlessAborted(ended, check(ended));
  } catch (error) {
    // The library's own errors come first, since another execution may own the run and its time.
    if (stopsRun(error)) {
      throw error;
    }
    refuseOver(clock);
    throw error;
  } finally {
    callOff();
  }
  // Also when the process was too busy for the timer.
  refuseOver(clock);
}
