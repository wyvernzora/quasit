import { addAbortListener } from "node:events";

import { codes, QuasitError } from "@quasit/core";

const longestMs = 30_000;

/**
 * What `read` answers, unless the caller leaves or the time is over before. The library repeats a listing whose
 * connection was lost for as long as the database is away, so a read can go on after this, and then ends at its signal.
 */
export async function inTime<Answer>(leaving: AbortSignal, read: (signal: AbortSignal) => Promise<Answer>) {
  const late = AbortSignal.timeout(longestMs);
  const signal = AbortSignal.any([leaving, late]);
  const given = Promise.withResolvers<never>();
  const listener = addAbortListener(signal, () => {
    given.reject(new QuasitError(late.aborted ? codes.timeout : codes.cancelled, "The read was given up"));
  });
  try {
    return await Promise.race([read(signal), given.promise]);
  } finally {
    listener[Symbol.dispose]();
  }
}
