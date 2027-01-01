import type { EvaluationHost, JsonObject, TaskRevision, TestPlan } from "@quasit/core";

import { attempt, ending } from "./journal.js";
import { callsOf } from "./recording/observations.js";
import type { Handler } from "./test-run.js";

/**
 * Evaluates any of these tasks, each time over a new journal and to the end of all of it. `opened` has every task that
 * was opened in any of them, and `calls` what one of them recorded: the task itself and then its calls.
 */
export function evaluating(
  revisions: readonly TaskRevision[],
  handlers: Readonly<Record<string, Handler>>,
  host: Partial<EvaluationHost> = {},
) {
  const opened: string[] = [];
  async function evaluate(task: string, input: JsonObject, test?: TestPlan) {
    const run = attempt({ revisions, handlers, ...host }, [], { task, input, ...(test !== undefined && { test }) });
    const ended = await ending(run.result);
    await run.settled;
    opened.push(...run.opened);
    const { records } = run.journal;
    return { ended, records, calls: callsOf(records) };
  }
  return { evaluate, opened };
}
