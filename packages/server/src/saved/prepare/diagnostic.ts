import type { TaskProblem, TaskRefusal } from "@quasit/core";

import type { AuthoredField } from "../commands/bounds.js";

/** A mistake that the author can correct in the field it names. */
export interface Diagnostic extends Omit<TaskProblem, "field" | "reason" | "explanation"> {
  readonly field: AuthoredField;
  readonly code: string;
  /** It quotes nothing of what was written. */
  readonly message: string;
}

const maxMessage = 512;

/** What to tell the author of a refusal. */
export function diagnosticOf({ message, problem }: TaskRefusal): Diagnostic {
  const { reason, explanation = message, ...place } = problem;
  return { ...place, code: reason, message: explanation.slice(0, maxMessage).toWellFormed() };
}
