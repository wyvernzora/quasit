import { isWholeMs, type RunTime } from "../journal/workflow-time.js";
import { type Clock, systemClock } from "../start-up/launches.js";

export interface TimeSource extends Clock {
  /** Milliseconds that no change of the system clock moves. They mean nothing in another process. */
  monotonic(): number;
}

const systemTime: TimeSource = { ...systemClock, monotonic: () => performance.now() };

export interface RunTimeouts {
  /** The one sealed for the run. */
  readonly hostMs: number;
  readonly rootTaskMs: number;
}

export interface RunClock {
  /** Whole milliseconds, and 0 from the very moment the run's time is over. */
  remainingMs(): number;
  /** Call `work` once the time is over, unless the function returned is called before. */
  onEnd(work: () => void): () => void;
}

/** Node fires a longer timer at once. */
const longestTimerMs = 2 ** 31 - 1;

/**
 * What is left to this attempt of the time that the run has had since it was first claimed. Make one at each attempt.
 * Its count ends never late. It ends early by less than a millisecond, since it counts in whole ones and fractions
 * would not add up, and by what passes between the two samples it starts from, which is taken off the time. `onEnd`
 * calls `work` once a timer finds the count over, which is as late as that timer runs.
 * It is wrong by as much as the system clock was changed between the process that claimed the run and this one.
 */
export function runClock(
  { claimedAt, capAt }: RunTime,
  { hostMs, rootTaskMs }: RunTimeouts,
  time: TimeSource = systemTime,
): RunClock {
  // Before the epoch, so that what passes between the two is taken off the time and not added.
  const anchoredAt = Math.floor(time.monotonic());
  const now = time.now();
  if (![claimedAt, capAt, hostMs, rootTaskMs, now].every(isWholeMs)) {
    throw new Error("The time of a run is not in whole milliseconds");
  }
  const durationMs = Math.min(capAt - claimedAt, hostMs, rootTaskMs);
  const allowanceMs = Math.min(durationMs, claimedAt + durationMs - now);
  const remainingMs = () => Math.max(0, allowanceMs - (Math.floor(time.monotonic()) - anchoredAt));
  return {
    remainingMs,
    onEnd(work) {
      let callOff: () => void;
      const arm = () => {
        callOff = time.after(Math.min(remainingMs(), longestTimerMs), () => {
          if (remainingMs() === 0) {
            work();
          } else {
            arm();
          }
        });
      };
      arm();
      return () => {
        callOff();
      };
    },
  };
}
