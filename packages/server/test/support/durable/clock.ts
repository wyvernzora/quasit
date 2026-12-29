import type { Clock } from "../../../dist/durable/start-up/launches.js";

/** A clock that stands still until it is set or advanced, which calls what has come due. */
export function fakeClock(): Clock & { set(at: number): void; advance(ms: number): void; armed(): number } {
  let now = 0;
  const waiting = new Map<() => void, number>();
  return {
    now: () => now,
    after(ms, work) {
      waiting.set(work, now + ms);
      return () => {
        waiting.delete(work);
      };
    },
    set(at) {
      now = at;
    },
    /** How many calls are waiting to come due. */
    armed: () => waiting.size,
    advance(ms) {
      now += ms;
      for (const [work, due] of waiting) {
        if (due <= now) {
          waiting.delete(work);
          work();
        }
      }
    },
  };
}
