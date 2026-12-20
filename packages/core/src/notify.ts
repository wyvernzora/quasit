/** A diagnostic observer cannot turn a completed operation into a failed one. */
export function notify<T>(observer: ((value: T) => unknown) | undefined, value: T) {
  try {
    void Promise.resolve(observer?.(value)).catch(() => undefined);
  } catch {
    // Synchronous observers have the same isolation as asynchronous ones.
  }
}
