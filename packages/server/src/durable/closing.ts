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
