/** What bounds the time of a task, apart from when it is entered. */
export interface TimeBounds {
  /** The task's own. */
  readonly timeoutMs: number;
  /** The recorded end of the task that called it. The root has the run's, which another attempt can have otherwise. */
  readonly callerEnd: number;
}

/** Until when a task may run that is entered at `at`. The caller's end is exact, so the sum need not be. */
export const endOf = (at: number, { timeoutMs, callerEnd }: TimeBounds) => Math.min(at + timeoutMs, callerEnd);
