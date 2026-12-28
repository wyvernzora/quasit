import { addAbortListener } from "node:events";

import { codes, QuasitError } from "@quasit/core";

/**
 * Run one piece of work at a time, in the order asked. A caller waits for those ahead of it until `deadline`, a time
 * from `Date.now()`, which rejects as `timeout`, or until `signal` aborts, which rejects as `cancelled`. Either way it
 * leaves the line, and the work behind it still waits for the work ahead.
 */
export function checkQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return async <T>(deadline: number, signal: AbortSignal, work: () => Promise<T>) => {
    const ahead = tail;
    const { promise: done, resolve: release } = Promise.withResolvers<undefined>();
    tail = ahead.then(() => done);
    const { promise: given, reject } = Promise.withResolvers<never>();
    const timeout = () => new QuasitError(codes.timeout, "The check waited past its deadline");
    const cancelled = () => new QuasitError(codes.cancelled, "The check was cancelled");
    const timer = setTimeout(() => {
      reject(timeout());
    }, deadline - Date.now());
    const listener = addAbortListener(signal, () => {
      reject(cancelled());
    });
    try {
      try {
        await Promise.race([ahead, given]);
        // The line may have been empty, or have emptied, after either.
        if (signal.aborted) {
          throw cancelled();
        }
        if (Date.now() >= deadline) {
          throw timeout();
        }
      } finally {
        clearTimeout(timer);
        listener[Symbol.dispose]();
      }
      return await work();
    } finally {
      release(undefined);
    }
  };
}

/**
 * Run `work` until `deadline`, a time from `Date.now()`, which rejects as `timeout`, or until `signal` aborts, which
 * rejects as `cancelled`, whichever comes first, and never start it when `signal` has already aborted. The signal `work`
 * is given aborts once either has happened or the work is done, so that whatever it started stops.
 */
export async function bounded<T>(deadline: number, signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>) {
  if (signal.aborted) {
    throw new QuasitError(codes.cancelled, "The check was cancelled");
  }
  const stop = new AbortController();
  const { promise: stopped, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    reject(new QuasitError(codes.timeout, "The check passed its deadline"));
  }, deadline - Date.now());
  const listener = addAbortListener(signal, () => {
    reject(new QuasitError(codes.cancelled, "The check was cancelled"));
  });
  try {
    return await Promise.race([work(stop.signal), stopped]);
  } finally {
    clearTimeout(timer);
    listener[Symbol.dispose]();
    stop.abort();
  }
}
