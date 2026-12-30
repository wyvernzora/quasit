/** What has begun and can still act, each until it is ended. */
export function workUnderWay() {
  const active = new Set<symbol>();
  const { promise: stopped, resolve } = Promise.withResolvers<undefined>();
  let isLast = false;
  const settle = () => {
    if (isLast && active.size === 0) {
      resolve(undefined);
    }
  };
  return {
    /** Counts one until the function returned is called, however often it is. */
    begin: () => {
      const work = Symbol("work");
      active.add(work);
      return () => {
        active.delete(work);
        settle();
      };
    },
    count: () => active.size,
    /** Resolves once nothing is under way. Nothing may begin after the first call. */
    stopped: () => {
      isLast = true;
      settle();
      return stopped;
    },
  };
}

/** Do `close` once, however often it is asked for, and refuse the rest from when it begins. */
export function closeOnce(close: (graceMs: number) => Promise<void>) {
  let closing: Promise<void> | undefined;
  return {
    // The library is the process's, so a later launch would answer for this one.
    refuseClosed: () => {
      if (closing) {
        throw new Error("The durable runs are closed");
      }
    },
    close: (graceMs: number) => {
      closing ??= close(graceMs);
      return closing;
    },
  };
}
