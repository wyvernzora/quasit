import { setTimeout as sleep } from "node:timers/promises";

/**
 * Look at once, and again and again until `stop` is called. `look` answers after how many milliseconds to look again,
 * and never rejects. The `look` that is returned ends the pause, or has the look that is under way followed by another
 * at once. `stop` aborts the signal, ends the pause and waits for the look that is under way.
 */
export function keepLooking(look: (stopping: AbortSignal) => Promise<number>) {
  const stopping = new AbortController();
  let woken = new AbortController();
  const repeat = async () => {
    while (!stopping.signal.aborted) {
      // Before the look, which may have missed what it is woken for while it is under way.
      woken = new AbortController();
      const pauseMs = await look(stopping.signal);
      await sleep(pauseMs, undefined, { signal: woken.signal }).catch(() => undefined);
    }
  };
  const ended = repeat();
  const wake = () => {
    woken.abort();
  };
  const stop = () => {
    stopping.abort();
    wake();
    return ended;
  };
  return { look: wake, stop };
}
