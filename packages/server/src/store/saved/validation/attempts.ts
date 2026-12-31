import type { Digest } from "../../../saved/identity/ids.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** Not `now()`, which is when the transaction began, and so before its wait for the lock. */
const nowMs = "floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint";

export interface CheckAttempt {
  readonly attemptId: string;
  /** The same for any two attempts that must not both go on. */
  readonly requestKey: Digest;
  /** Of all that was read for the attempt. */
  readonly subjectDigest: Digest;
  readonly snapshotId: string;
}

/**
 * End every attempt that ran out. Each decision on an attempt does this first, so that one that was found to have ended
 * stays ended if the clock goes back. `session` holds the lock of the workspace, here and below.
 */
export async function removeExpiredAttempts(session: Queryable) {
  await guarded(session.query(`DELETE FROM quasit_check_attempt WHERE expires_at <= ${nowMs}`));
}

const insertAttempt = `INSERT INTO quasit_check_attempt
  (request_key, attempt_id, snapshot_id, subject_digest, expires_at)
VALUES ($1, $2, $3, $4, ${nowMs} + $5::bigint)
ON CONFLICT (request_key) DO NOTHING RETURNING expires_at::float8 AS "expiresAt"`;

/** Claim the key for so long. Answers until when, or nothing if another attempt holds it. */
export async function startAttempt(
  session: Queryable,
  { attemptId, requestKey, subjectDigest, snapshotId }: CheckAttempt,
  leaseMs: number,
): Promise<number | undefined> {
  const values = [requestKey, attemptId, snapshotId, subjectDigest, leaseMs];
  const { rows } = await guarded(session.query(insertAttempt, values));
  return (rows as { readonly expiresAt: number }[])[0]?.expiresAt;
}

const deleteAttempt = `DELETE FROM quasit_check_attempt
WHERE request_key = $1 AND attempt_id = $2 AND snapshot_id = $3 AND subject_digest = $4 AND expires_at > ${nowMs}`;

/** End an attempt. Answers whether it still held, for exactly this subject. */
export async function endAttempt(
  session: Queryable,
  { attemptId, requestKey, subjectDigest, snapshotId }: CheckAttempt,
): Promise<boolean> {
  const values = [requestKey, attemptId, snapshotId, subjectDigest];
  return (await guarded(session.query(deleteAttempt, values))).rowCount === 1;
}
