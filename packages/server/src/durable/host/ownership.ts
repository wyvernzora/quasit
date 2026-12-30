import { stopsRun } from "../library.js";

import type { Conditions } from "./attempt.js";
import { refuseOver } from "./clock.js";

/**
 * Asks once who owns the run and waits no longer than until its time is over, for which this throws a `timeout`, or
 * until the runs close. The query itself cannot be ended, and what it says after that changes nothing.
 */
export async function checkInTime(ask: () => Promise<void>, { clock, closing }: Pick<Conditions, "clock" | "closing">) {
  refuseOver(clock);
  closing.throwIfAborted();
  const { promise: ended, resolve, reject } = Promise.withResolvers<undefined>();
  const callOff = clock.onEnd(() => {
    resolve(undefined);
  });
  const close = () => {
    reject(new Error("The runs close"));
  };
  closing.addEventListener("abort", close, { once: true });
  try {
    await Promise.race([ask(), ended]);
  } catch (error) {
    // The library's own errors come first, since another execution may own the run and its time.
    if (stopsRun(error)) {
      throw error;
    }
    refuseOver(clock);
    throw error;
  } finally {
    callOff();
    closing.removeEventListener("abort", close);
  }
  // Also when the process was too busy for the timer.
  refuseOver(clock);
}
