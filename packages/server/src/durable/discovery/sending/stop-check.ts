import { addAbortListener } from "node:events";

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

/** Call `work` with the refusal as soon as the call has to begin nothing more, unless the function returned is called. */
export function onStop(stops: StopConditions, work: (refusal: unknown) => void) {
  const look = () => {
    try {
      refuseStoppedCall(stops);
    } catch (error) {
      work(error);
    }
  };
  const listeners = [stops.signal, stops.closing].map(signal => addAbortListener(signal, look));
  const callOff = stops.clock.onEnd(look);
  return () => {
    callOff();
    listeners.forEach(listener => {
      listener[Symbol.dispose]();
    });
  };
}
