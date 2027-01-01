import { codes, QuasitError } from "@quasit/core";

import type { ServeHost } from "./command.js";

/** How long a server may take to close after the grace. What it waits for then ends within half a minute. */
const closingMs = 60_000;

/**
 * When a server of saved tasks has to end whether it can or not, from its start on: at once if the lock of its database
 * is lost, since another server can have it then, and a minute after the grace of the first signal, after the second
 * signal or after a start that failed, whichever is first.
 */
export function forcedEnd(signals: ServeHost["signals"], graceSeconds: number) {
  const over = Promise.withResolvers<never>();
  const endAfter = (graceMs: number) => {
    const tooLate = () => {
      over.reject(new QuasitError(codes.timeout, "The server did not close in time"));
    };
    setTimeout(tooLate, graceMs + closingMs).unref();
  };
  let graceMs = graceSeconds * 1000;
  const onSignal = () => {
    endAfter(graceMs);
    graceMs = 0;
  };
  signals.on("SIGTERM", onSignal);
  signals.on("SIGINT", onSignal);
  return {
    /** Rejects with the reason. */
    over: over.promise,
    onLost: () => {
      over.reject(new QuasitError(codes.unavailable, "The database was lost"));
    },
    onFailedStart: () => {
      endAfter(0);
    },
    stopListening: () => {
      signals.off("SIGTERM", onSignal);
      signals.off("SIGINT", onSignal);
    },
  };
}
