/** Work that shutdown waits for. Each tracked promise must never reject. */
export function pendingWork() {
  const pending = new Set<Promise<void>>();
  const track = (work: Promise<void>) => {
    pending.add(work);
    void work.then(() => pending.delete(work));
  };
  /** Resolves once every tracked promise has settled, including any tracked meanwhile. */
  const drain = async () => {
    while (pending.size) {
      await Promise.all(pending);
    }
  };
  return { track, drain };
}
