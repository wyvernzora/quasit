import { addAbortListener } from "node:events";

import { codes, QuasitError } from "@quasit/core";

const longestMs = 30_000;

/**
 * What `work` answers, unless the time is over before or the caller leaves. A command is given no `leaving`, as whoever
 * leaves does not take it back. The library repeats a listing whose connection was lost for as long as the database is
 * away, so a read can go on after this, and then ends at its signal. Of a request to stop a run that is given up so,
 * nobody knows whether it was stored.
 */
export async function inTime<Answer>(
  leaving: AbortSignal | undefined,
  work: (signal: AbortSignal) => Promise<Answer>,
): Promise<Answer> {
  const late = AbortSignal.timeout(longestMs);
  const signal = AbortSignal.any(leaving ? [leaving, late] : [late]);
  const ended = Promise.withResolvers<never>();
  // Nobody waits for it if the work never begins.
  ended.promise.catch(() => undefined);
  const listener = addAbortListener(signal, () => {
    ended.reject(signal.reason);
  });
  try {
    signal.throwIfAborted();
    return await Promise.race([work(signal), ended.promise]);
  } catch (error) {
    // Work that looks at the signal itself can reject first, and with anything.
    if (signal.aborted) {
      throw new QuasitError(late.aborted ? codes.timeout : codes.cancelled, "The wait was given up");
    }
    throw error;
  } finally {
    listener[Symbol.dispose]();
  }
}
