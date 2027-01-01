import { codes, QuasitError } from "@quasit/core";

import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { type AttemptKey, attemptValues, byAttempt, validCount } from "./attempt.js";

/** What a grant is for, each name compared as it is. */
export interface GrantIdentity {
  readonly task: string;
  readonly revision: string;
  readonly provider: string;
  readonly model: string;
}

/** What one execution may spend on one grant. */
export interface SpendLimits {
  readonly maxRequests: number;
  readonly maxTokens: number;
  /**
   * `soft` stops the requests after the one that reaches `maxTokens`, so those under way can pass it. `hard` lets
   * through only a request that is proven to stay within it.
   */
  readonly tokenCeiling: "soft" | "hard";
}

export interface SpendRequest {
  readonly key: AttemptKey;
  readonly grant: GrantIdentity;
  readonly limits: SpendLimits;
  /** The most tokens the whole request can use, its input included. Only a bound that something enforces. */
  readonly boundTokens?: number | undefined;
}

/** Only `fresh` lets the caller go on to its own checks before it sends, and only once its transaction is committed. */
export interface Reservation {
  readonly outcome: "fresh" | "existing";
}

interface Held {
  readonly requests: number;
  readonly tokens: number;
  readonly unbounded: number;
}

const compareAttempt = `SELECT (task, revision, provider, model) = ($5, $6, $7, $8)
  AND bound_tokens IS NOT DISTINCT FROM $9::bigint AS same
FROM quasit_model_spend WHERE ${byAttempt}`;

/** A request whose use is not known holds its bound, and one without a bound is counted apart. */
const readHeld = `SELECT count(*)::float8 AS requests,
  coalesce(sum(coalesce(used_tokens, bound_tokens)), 0)::float8 AS tokens,
  count(*) FILTER (WHERE used_tokens IS NULL AND bound_tokens IS NULL)::float8 AS unbounded
FROM quasit_model_spend
WHERE execution_kind = $1 AND execution_id = $2 AND (task, revision, provider, model) = ($3, $4, $5, $6)`;

const insertAttempt = `INSERT INTO quasit_model_spend
  (execution_kind, execution_id, path, attempt, task, revision, provider, model, bound_tokens, reserved_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, floor(extract(epoch FROM clock_timestamp()) * 1000))`;

/**
 * Debit one request, before it is sent, in the caller's transaction.
 *
 * The caller has locked the execution's owner in an earlier statement of that READ COMMITTED transaction, so that no
 * other reserves for it at once. A grant is spent by one execution alone, so that is enough. Each statement here then
 * sees all that was committed under that lock. At REPEATABLE READ or without the lock, two callers can both take the
 * last request. At SERIALIZABLE the second fails with 40001.
 */
export async function reserveModelSpend(db: Queryable, request: SpendRequest): Promise<Reservation> {
  const { key, grant, limits, boundTokens } = request;
  const grantValues = [grant.task, grant.revision, grant.provider, grant.model];
  const values = [...attemptValues(key), ...grantValues, boundTokens ?? null];
  validText(...grantValues);
  validAmounts(limits, boundTokens);
  if (await isReserved(db, values)) {
    return { outcome: "existing" };
  }
  const { rows } = await guarded(db.query(readHeld, [key.execution.kind, key.execution.id, ...grantValues]));
  const held = rows[0] as Held;
  refuseSpent(held, limits);
  // Not equality with "hard", so that a value the type forbids does not pass for the lax one.
  if (limits.tokenCeiling !== "soft") {
    refuseUnproven(held, limits.maxTokens, boundTokens);
  }
  await guarded(db.query(insertAttempt, values));
  return { outcome: "fresh" };
}

function validAmounts({ maxRequests, maxTokens }: SpendLimits, boundTokens: number | undefined) {
  validCount(maxRequests, "Request limit");
  validCount(maxTokens, "Token limit");
  if (boundTokens !== undefined) {
    validCount(boundTokens, "Token bound");
  }
}

async function isReserved(db: Queryable, values: unknown[]) {
  const { rows } = await guarded(db.query(compareAttempt, values));
  const existing = rows[0] as { same: boolean } | undefined;
  if (existing && !existing.same) {
    throw new QuasitError(codes.invalid, "The attempt is already reserved for another request");
  }
  return existing !== undefined;
}

function refuseSpent(held: Held, { maxRequests, maxTokens }: SpendLimits) {
  if (held.requests >= maxRequests || held.tokens >= maxTokens) {
    throw new QuasitError(codes.limit, "The model grant for this request is spent");
  }
}

function refuseUnproven(held: Held, maxTokens: number, boundTokens: number | undefined) {
  if (boundTokens === undefined || held.unbounded > 0) {
    throw new QuasitError(codes.unavailable, "A hard token limit needs a proven bound on every request");
  }
  if (boundTokens > maxTokens - held.tokens) {
    throw new QuasitError(codes.limit, "The request can use more tokens than its model grant has left");
  }
}
