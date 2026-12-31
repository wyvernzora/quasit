import { codes, QuasitError } from "@quasit/core";

import { isWholeMs, type RunTime } from "../journal/workflow-time.js";
import { type Clock, systemClock } from "../start-up/launches.js";

export interface TimeSource extends Clock {
  /** Milliseconds that no change of the system clock moves. They mean nothing in another process. */
  monotonic(): number;
}

const systemTime: TimeSource = { ...systemClock, monotonic: () => performance.now() };

/** What both clocks said at one time. */
export interface Moment {
  readonly wallMs: number;
  readonly monotonicMs: number;
}

export function momentNow(time: TimeSource = systemTime): Moment {
  // First, so that what passes between the two is taken off a run's time and not added.
  const monotonicMs = Math.floor(time.monotonic());
  return { wallMs: time.now(), monotonicMs };
}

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
  /** As much of the time as `ms` from now, or all that is left if that is less. */
  within(ms: number): RunClock;
}

/** What a run's records are timed by, in whole milliseconds since the epoch. */
export interface RunTimes {
  /** What the system clock said as the attempt began and what has passed since, so that no change of it counts. */
  readonly now: () => number;
  /** When the run's time is over. The same at every attempt, unless an operator's resume starts that time anew. */
  readonly deadlineAt: number;
  /** When it is over for this attempt, by `now`: before `deadlineAt` if the attempt began at a time before the claim. */
  readonly endsAt: number;
}

/** Node fires a longer timer at once. */
const longestTimerMs = 2 ** 31 - 1;

/**
 * What is left to this attempt of the time that the run has had since it was first claimed. Make one at each attempt,
 * from the moment at which the attempt began, so that no change of the system clock after that counts.
 * Its count ends never late. It ends early by less than a millisecond, since it counts in whole ones and fractions
 * would not add up, and by what passes between the two samples it starts from, which is taken off the time. `onEnd`
 * calls `work` once a timer finds the count over, which is as late as that timer runs.
 * It is wrong by as much as the system clock was changed between the process that claimed the run and this one.
 */
export function runClock(
  { claimedAt, capAt }: RunTime,
  { hostMs, rootTaskMs }: RunTimeouts,
  time: TimeSource = systemTime,
  { wallMs, monotonicMs }: Moment = momentNow(time),
): RunClock & RunTimes {
  if (![claimedAt, capAt, hostMs, rootTaskMs, wallMs].every(isWholeMs)) {
    throw new Error("The time of a run is not in whole milliseconds");
  }
  const durationMs = Math.min(capAt - claimedAt, hostMs, rootTaskMs);
  const deadlineAt = claimedAt + durationMs;
  // Never more than the whole time is left, however far the system clock was set back since the claim.
  const endsAt = Math.min(claimedAt, wallMs) + durationMs;
  return {
    ...countdown(endsAt - wallMs, monotonicMs, time),
    now: () => wallMs + Math.floor(time.monotonic()) - monotonicMs,
    deadlineAt,
    endsAt,
  };
}

/** What a run ends with once its time is over, as it does when core's own is. */
export const timeOver = () => new QuasitError(codes.timeout, "The time of the run is over");

export function refuseOver(clock: RunClock) {
  if (clock.remainingMs() === 0) {
    throw timeOver();
  }
}

/** The clock of an allowance that began at this reading of the monotonic clock. */
function countdown(allowanceMs: number, anchoredAt: number, time: TimeSource): RunClock {
  const now = () => Math.floor(time.monotonic());
  const leftAt = (moment: number) => Math.max(0, allowanceMs - (moment - anchoredAt));
  const remainingMs = () => leftAt(now());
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
    within(ms) {
      // One reading for both, or what passes between two would be taken off twice.
      const moment = now();
      return countdown(Math.min(ms, leftAt(moment)), moment, time);
    },
  };
}
