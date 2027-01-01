import type { RunBudget } from "../budget/run.js";

import type { Recorded } from "./port.js";

/** What bounds the time of a task, apart from when it is entered. */
export interface TimeBounds {
  /** The task's own. */
  readonly timeoutMs: number;
  /** The recorded end of the task that called it. The root has the run's, which another attempt can have otherwise. */
  readonly callerEnd: number;
}

/** Until when a task may run that is entered at `at`. The caller's end is exact, so the sum need not be. */
export const endOf = (at: number, { timeoutMs, callerEnd }: TimeBounds) => Math.min(at + timeoutMs, callerEnd);

/**
 * Go on with the time of a task that an earlier attempt entered. The run can be over before what was recorded. A task
 * that had no time as it was entered never started, and does not now, whatever is still to be gone through.
 */
export function restoreTime({ deadline }: RunBudget, { at, deadlineAt }: Recorded<"enter">) {
  if (at >= deadlineAt) {
    deadline.tighten(0);
  }
  deadline.restore(deadlineAt);
}
