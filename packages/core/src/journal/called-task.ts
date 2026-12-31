import type { RunBudget } from "../budget/run.js";
import { failureCode } from "../engine/run-error.js";
import { codes, QuasitError } from "../errors.js";

import type { CallQueue } from "./call-queue.js";
import { failedOutcome } from "./outcome.js";
import type { CallOutcome } from "./port.js";
import { cancelled, stopOf } from "./replay.js";

type TaskDeadline = RunBudget["deadline"];

/** All that a caller is told of the failure of a task. */
export const taskFailure = (alias: string, error: unknown) =>
  new QuasitError(failureCode(error), "Task failed: " + alias);

/** What a call that never began ends with: the limit that its caller ran out of, or else a cancellation. */
export function unstarted({ deadline }: RunBudget) {
  const stop = stopOf(deadline);
  return stop?.code === codes.limit ? stop : cancelled();
}

/** The call of a task, which its caller need not wait for once the task was stopped. */
export function calledTask(alias: string, caller: TaskDeadline) {
  let begun: { readonly deadline: TaskDeadline; readonly calls: CallQueue } | undefined;
  return {
    begin: (deadline: TaskDeadline, calls: CallQueue) => {
      begun = { deadline, calls };
    },
    /** Call `leave` if the time of the task ends, or has ended, while its caller still goes on. */
    leaveInTime: (deadline: TaskDeadline, leave: () => void) => {
      deadline.stopped().catch((error: unknown) => {
        if (failureCode(error) === codes.timeout && !stopOf(caller)) {
          leave();
        }
      });
    },
    /** Stop all that the task has called, and answer how the task ended. */
    stop: (): CallOutcome => {
      begun?.calls.stop();
      const outcome = begun?.deadline.outcome() ?? { error: stopOf(caller) ?? cancelled() };
      return "value" in outcome
        ? { status: "succeeded", output: outcome.value }
        : failedOutcome(taskFailure(alias, outcome.error));
    },
  };
}
