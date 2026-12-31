import { codes, QuasitError } from "@quasit/core";

import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { type AttemptKey, attemptValues, byAttempt, validCount } from "./attempt.js";

const settleAttempt = `UPDATE quasit_model_spend SET used_tokens = $5::bigint
WHERE ${byAttempt} AND used_tokens IS NULL`;

const readUsed = `SELECT used_tokens = $5::bigint AS same FROM quasit_model_spend WHERE ${byAttempt}`;

export interface Settlement {
  readonly outcome: "settled" | "existing";
}

/**
 * Record what a reserved request really used, also when that is over its bound. It needs no lock and no owner, so spend
 * can be told after its execution has ended. Not to be called for a request whose whole use is not known: that one
 * stays reserved.
 */
export async function settleModelSpend(db: Queryable, key: AttemptKey, usedTokens: number): Promise<Settlement> {
  validCount(usedTokens, "Token usage");
  const values = [...attemptValues(key), usedTokens];
  const { rowCount } = await guarded(db.query(settleAttempt, values));
  if (rowCount === 1) {
    return { outcome: "settled" };
  }
  const { rows } = await guarded(db.query(readUsed, values));
  const existing = rows[0] as { same: boolean } | undefined;
  if (!existing) {
    throw new QuasitError(codes.invalid, "The attempt was never reserved");
  }
  if (!existing.same) {
    throw new QuasitError(codes.invalid, "The attempt is already settled with another usage");
  }
  return { outcome: "existing" };
}
