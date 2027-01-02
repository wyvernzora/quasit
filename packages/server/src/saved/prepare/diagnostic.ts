import type { TaskProblem, TaskRefusal } from "@quasit/core";

import type { AuthoredField } from "../commands/bounds.js";

/** A mistake that the author can correct in the field it names. */
export interface Diagnostic extends Omit<TaskProblem, "field" | "reason" | "explanation"> {
  readonly field: AuthoredField;
  readonly code: string;
  /** One of the source can quote what was written, so it is for whoever may edit the task alone. */
  readonly message: string;
}

/** The most that a diagnostic or a finding has of what a compiler says, which names the cause at its end. */
export const maxMessage = 2_048;

/** A message as it may be told, which ends with an ellipsis where it is cut. */
export function boundedMessage(message: string) {
  const whole = message.toWellFormed();
  // Without the half of a pair that the cut leaves.
  return whole.length > maxMessage ? whole.slice(0, maxMessage - 1).replace(/[\uD800-\uDBFF]$/, "") + "…" : whole;
}

/** What to tell the author of a refusal. */
export function diagnosticOf({ message, problem }: TaskRefusal): Diagnostic {
  const { reason, explanation = message, ...place } = problem;
  return { ...place, code: reason, message: boundedMessage(explanation) };
}
