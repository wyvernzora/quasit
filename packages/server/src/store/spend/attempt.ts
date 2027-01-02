import { codes, QuasitError } from "@quasit/core";

import { validText } from "../failure.js";

/** Whose allowance is spent. A run and a poll with the same ID share nothing. */
export interface Execution {
  readonly kind: "run" | "poll";
  /** The ID of the run's automation, or of the poll's decision. */
  readonly id: string;
}

/** One physical request. Every kind of attempt has a number of its own, from zero: a retry or a repair too. */
export interface AttemptKey {
  readonly execution: Execution;
  /** The place of the invocation in its execution. */
  readonly path: string;
  readonly attempt: number;
}

/** The one row of the attempt whose `attemptValues` are the first parameters. */
export const byAttempt = "execution_kind = $1 AND execution_id = $2 AND path = $3 AND attempt = $4::bigint";

export function attemptValues({ execution, path, attempt }: AttemptKey) {
  validText(execution.id, path);
  validCount(attempt, "Attempt");
  return [execution.kind, execution.id, path, attempt];
}

export function validCount(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new QuasitError(codes.invalid, `${name} is not a non-negative safe integer`);
  }
}
