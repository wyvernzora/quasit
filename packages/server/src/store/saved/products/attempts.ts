import type { Digest } from "../../../saved/identity/ids.js";
import type { Failures, StoredAttempt } from "../../../saved/prepare/attempt/standing.js";
import type { OutcomeKey } from "../../../saved/prepare/stored-outcome.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

import type { PreparedMember } from "./members.js";

/** Not `now()`, which is when the transaction began, and so before its wait for the lock. */
const nowMs = "floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint";

/** What is known of a version that a snapshot selects. */
export interface MemberState {
  /** Null where the version is gone, and false where it is not the one that is expected. */
  readonly isIntact: boolean | null;
  /** Null without an outcome, and false for one of another source. */
  readonly isOutcomeOfSource: boolean | null;
  readonly productDigest: Digest | null;
  readonly diagnostic: Uint8Array | null;
  readonly attempt: StoredAttempt | undefined;
}

type StateRow = Omit<MemberState, "attempt"> & Omit<StoredAttempt, "failures"> & { readonly failures: number | null };

const readState = `SELECT version.authored_digest = $5 AND version.driver = $6 AS "isIntact",
  outcome.authored_digest = $5 AS "isOutcomeOfSource", outcome.product_digest AS "productDigest", outcome.diagnostic,
  attempt.attempt_id IS NOT NULL AS "isClaimed", attempt.failures, attempt.reason,
  attempt.retry_at::float8 AS "retryAt", ${nowMs}::float8 AS now
FROM quasit_snapshot_task AS member
LEFT JOIN quasit_task_version AS version ON version.id = member.version_id
LEFT JOIN quasit_task_outcome AS outcome ON outcome.version_id = member.version_id AND outcome.abi = $4
LEFT JOIN quasit_task_attempt AS attempt ON attempt.version_id = member.version_id AND attempt.abi = $4
WHERE member.snapshot_id = $1 AND member.task_id = $2 AND member.version_id = $3`;

/** Nothing if the snapshot does not select this version. A product is not read. `session` holds the workspace's lock. */
export async function memberState(
  session: Queryable,
  { snapshotId, taskId, versionId, authoredDigest, driver, abi }: PreparedMember,
): Promise<MemberState | undefined> {
  const values = [snapshotId, taskId, versionId, abi, authoredDigest, driver];
  const [row] = (await guarded(session.query(readState, values))).rows as StateRow[];
  if (!row) {
    return undefined;
  }
  const { isIntact, isOutcomeOfSource, productDigest, diagnostic, failures, ...stored } = row;
  const attempt = failures === null ? undefined : { ...stored, failures };
  return { isIntact, isOutcomeOfSource, productDigest, diagnostic, attempt };
}

const writeExpiry = `UPDATE quasit_task_attempt
SET attempt_id = NULL, expires_at = NULL, failures = failures + 1, reason = 'abandoned',
  retry_at = expires_at + ($3::bigint[])[failures + 1]
WHERE version_id = $1 AND abi = $2 AND expires_at <= ${nowMs}`;

/**
 * End a claim that ran out, as a failure at the time it did. `retryDelaysMs` has the wait after each failure in a row,
 * and there is no earliest time after the last. Every decision on an attempt does this first, so that what it tells of
 * the claim stays true if the clock goes back.
 */
export async function expireClaim(
  session: Queryable,
  { versionId, abi }: OutcomeKey,
  retryDelaysMs: readonly number[],
) {
  await guarded(session.query(writeExpiry, [versionId, abi, retryDelaysMs]));
}

export interface Claim extends Failures {
  readonly attemptId: string;
}

const writeClaim = `INSERT INTO quasit_task_attempt (version_id, abi, attempt_id, expires_at, failures, reason)
VALUES ($1, $2, $3, ${nowMs} + $4::bigint, $5, $6)
ON CONFLICT (version_id, abi) DO UPDATE SET attempt_id = excluded.attempt_id, expires_at = excluded.expires_at,
  failures = excluded.failures, reason = excluded.reason, retry_at = NULL`;

/**
 * Put the claim in place of whatever attempt there is. It asks for nothing itself, since the same decision has found,
 * under the lock of the workspace, that no claim holds.
 */
export async function claimAttempt(
  session: Queryable,
  { versionId, abi }: OutcomeKey,
  { attemptId, failures, reason }: Claim,
  leaseMs: number,
) {
  await guarded(session.query(writeClaim, [versionId, abi, attemptId, leaseMs, failures, reason]));
}

const deleteClaim = `DELETE FROM quasit_task_attempt
WHERE version_id = $1 AND abi = $2 AND attempt_id = $3 AND expires_at > ${nowMs}`;

/**
 * Retire a claim that still holds. Answers whether it did, which lets its owner store an outcome in the same
 * transaction: nobody can claim the version before that ends, even if the claim would have run out by then.
 */
export async function retireClaim(session: Queryable, { versionId, abi }: OutcomeKey, attemptId: string) {
  return (await guarded(session.query(deleteClaim, [versionId, abi, attemptId]))).rowCount === 1;
}

const writeRelease = `UPDATE quasit_task_attempt
SET attempt_id = NULL, expires_at = NULL, failures = $4, reason = $5, retry_at = ${nowMs} + $6::bigint
WHERE version_id = $1 AND abi = $2 AND attempt_id = $3 AND expires_at > ${nowMs} RETURNING retry_at::float8 AS "retryAt"`;

/**
 * Give up a claim that still holds, with the failures up to now. Without a delay it has no earliest time. Answers
 * nothing, and has changed nothing, for one that ran out: it counts as abandoned.
 */
export async function releaseClaim(
  session: Queryable,
  { versionId, abi }: OutcomeKey,
  { attemptId, failures, reason }: Claim,
  delayMs: number | undefined,
) {
  const values = [versionId, abi, attemptId, failures, reason, delayMs ?? null];
  const { rows } = await guarded(session.query(writeRelease, values));
  return (rows as { readonly retryAt: number | null }[])[0];
}

const forget = "DELETE FROM quasit_task_attempt WHERE version_id = $1 AND abi = $2";

/**
 * Forget the attempts of a version, as if it had never been tried. The same decision has found that they are used up,
 * and so that no claim holds.
 */
export async function forgetAttempts(session: Queryable, { versionId, abi }: OutcomeKey) {
  await guarded(session.query(forget, [versionId, abi]));
}
