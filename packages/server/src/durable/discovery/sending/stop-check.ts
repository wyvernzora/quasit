import { refuseOver, type RunClock } from "../../host/clock.js";

/** What can stop a call, all of which can be read without a wait. */
export interface StopConditions {
  /** Aborts when nobody waits for the call any more. */
  readonly signal: AbortSignal;
  /** Aborts when the runs close. */
  readonly closing: AbortSignal;
  /** What is left of the run's time. */
  readonly clock: RunClock;
  /** Throws once the task that calls was stopped or its own time is over, also before `signal` tells. */
  readonly refuseStopped: () => void;
}

/** Refuse a call that has to begin nothing more. It waits for nothing, so it holds for what follows it at once. */
export function refuseStoppedCall({ signal, closing, clock, refuseStopped }: StopConditions) {
  signal.throwIfAborted();
  closing.throwIfAborted();
  refuseOver(clock);
  refuseStopped();
}
