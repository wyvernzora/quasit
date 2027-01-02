import type { RunBudget } from "../budget/run.js";

import type { Recorded } from "./port.js";
import { isBefore } from "./turns.js";

/** A time for which a run was away, to go on with a call later. */
export interface PastWait {
  /** Where the call that waited is in the run. */
  readonly path: string;
  /** How long the run was away for it: whole milliseconds, never negative. */
  readonly ms: number;
}

/** What bounds the time of a task, apart from when it is entered. */
export interface TimeBounds {
  /** The task's own. */
  readonly timeoutMs: number;
  /**
   * The recorded end of the task that called it, moved by the waits in there that came before. The root has the run's,
   * which another attempt can have otherwise.
   */
  readonly callerEnd: number;
}

/** Until when a task may run that is entered at `at`. The caller's end is exact, so the sum need not be. */
export const endOf = (at: number, { timeoutMs, callerEnd }: TimeBounds) => Math.min(at + timeoutMs, callerEnd);

/** Counted by the order of the calls: one that waits can have been opened before an earlier task was entered. */
export function waitedIn(waits: readonly PastWait[], path: string, before?: string) {
  const counted = waits.filter(
    wait => wait.path.startsWith(path + "/") && (before === undefined || isBefore(wait.path, before)),
  );
  return counted.reduce((sum, { ms }) => sum + ms, 0);
}

/**
 * Go on with the time of a task that an earlier attempt entered, in which the run was away for `waitedMs`. The run can be
 * over before that. A task that had no time as it was entered never started, and does not now, whatever is still to be
 * gone through.
 */
export function restoreTime({ deadline }: RunBudget, { at, deadlineAt }: Recorded<"enter">, waitedMs: number) {
  if (at >= deadlineAt) {
    deadline.tighten(0);
  }
  deadline.restore(deadlineAt + waitedMs);
}
