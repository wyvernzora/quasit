import type { BoundTask, BoundTool } from "../bind/tools.js";
import { codes, QuasitError } from "../errors.js";
import type { JsonObject } from "../json.js";
import type { InvocationTrace } from "../history/record.js";
import type { RunBudget } from "../budget/run.js";
import type { Snapshot } from "../snapshot-json.js";

/** The caller's recorder, when it records, and how it tracks a record so that it finishes only after it. */
export interface CallHistory {
  readonly record: Pick<InvocationTrace, "child"> | undefined;
  readonly track: (work: Promise<unknown>) => unknown;
}

/** Record a call that fails with `error` without running. Tracked, so the caller finishes after its record. */
function recordFailure(
  target: BoundTool,
  input: JsonObject | undefined,
  error: unknown,
  { record, track }: CallHistory,
) {
  if (record) {
    track(
      record.child(target, input, () => {
        throw error;
      }),
    );
  }
}

/**
 * An input its callee's own `maxBytes` cannot hold is never recorded as the call's input. The size is checked once,
 * here, when the call is made and before it can wait for a slot, for every child task call: one that runs and one a
 * test run answers, `pinned` or `mocked`. So no waiting call holds such an input, whatever ends its wait. A call it
 * refuses is recorded as a start without input and a finish failed with `limit`, and fails at once without taking a
 * slot. Only this refusal drops the input. The caller of a task learns only that the task failed, as for any failure
 * of it.
 */
export function refuseOversized(alias: string, target: BoundTool, input: Snapshot, history: CallHistory) {
  const limits = "task" in target ? target.task.manifest.limits : target.limits;
  if (input.bytes <= (limits?.maxBytes ?? Infinity)) {
    return;
  }
  const refusal = new QuasitError(codes.limit, "Exceeded maxBytes");
  recordFailure(target, undefined, refusal, history);
  throw "task" in target ? new QuasitError(codes.limit, "Task failed: " + alias) : refusal;
}

/**
 * The budget of a call to `target`, whose input its callee can hold. Whatever creating the budget still refuses, such
 * as a deadline already past, is recorded as any failure of a started call is, with the input the call was charged for.
 */
export function childScope(budget: RunBudget, target: BoundTask, input: Snapshot, history: CallHistory) {
  try {
    return budget.child(target.task.manifest.limits, input.bytes);
  } catch (error) {
    recordFailure(target, input.data, error, history);
    throw error;
  }
}
