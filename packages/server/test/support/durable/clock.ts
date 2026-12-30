import { runClock, type TimeSource } from "../../../dist/durable/host/clock.js";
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

/** The process's own time, further on by what a test has skipped. */
export function skippingTime() {
  let skippedMs = 0;
  let setMs = 0;
  const waiting = new Map<() => void, number>();
  const monotonic = () => performance.now() + skippedMs;
  const source: TimeSource = {
    now: () => Date.now() + Math.round(skippedMs) + setMs,
    monotonic,
    after(ms, work) {
      const callOff = () => {
        clearTimeout(timer);
        waiting.delete(fire);
      };
      const fire = () => {
        callOff();
        work();
      };
      const timer = setTimeout(fire, ms).unref();
      waiting.set(fire, monotonic() + ms);
      return callOff;
    },
  };
  /** As if the process were busy for so long: no timer is called for it. */
  const block = (ms: number) => {
    skippedMs += ms;
  };
  return {
    source,
    block,
    /** Let so much time pass, and call what has come due by then. */
    skip(ms: number) {
      block(ms);
      for (const [fire, due] of waiting) {
        if (due <= monotonic()) {
          fire();
        }
      }
    },
    /** Set the system clock forward by so much, or back. */
    setWall(ms: number) {
      setMs += ms;
    },
    reset: () => {
      setMs = 0;
      skippedMs = 0;
    },
  };
}

/** The time of the runs that this process evaluates. */
export const runsTime = skippingTime();

/** The clock of a run that has so much left of that time. */
export function timeLeft(ms: number) {
  const claimedAt = runsTime.source.now();
  return runClock({ claimedAt, capAt: claimedAt + ms }, { hostMs: ms, rootTaskMs: ms }, runsTime.source);
}
