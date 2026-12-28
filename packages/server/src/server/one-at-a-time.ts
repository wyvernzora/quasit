/**
 * A queue that runs each piece of work once every piece queued before it has ended, so that a settings write and a pull
 * never both check against a state the other is about to change.
 */
export function oneAtATime() {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    /** Run `work` after everything queued before it. Settles as `work` does. */
    run<T>(work: () => Promise<T>): Promise<T> {
      const next = queue.then(work);
      queue = next.catch(() => undefined);
      return next;
    },
    /** Resolves once everything queued so far has ended. */
    drain: () => queue.then(() => undefined),
  };
}

export type Queue = ReturnType<typeof oneAtATime>;
