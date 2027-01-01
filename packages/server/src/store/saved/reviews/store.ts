import { codes, QuasitError } from "@quasit/core";

import type { ReviewSelection, StoredReview } from "../../../saved/review/stored.js";
import { nowMs } from "../../database-clock.js";
import { guarded, validText } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

const insertRow = `INSERT INTO quasit_review (id, operation, actor, installation_id, restore_epoch, live_activation,
  target_activation, snapshot_id, settings_id, context_id, draft_seq, case_ids, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::text[], ${nowMs} + $13::bigint)
RETURNING expires_at::float8 AS "expiresAt"`;

/** Keep a selection for its review, for so long. Answers until when. `session` holds the lock of the workspace. */
export async function insertReview(session: Queryable, review: ReviewSelection, lifetimeMs: number): Promise<number> {
  const { id, operation, actor, installationId, restoreEpoch, liveId, targetId } = review;
  const { snapshotId, settingsId, contextId, draftSeq, caseIds } = review;
  const { rows } = await guarded(
    session.query(insertRow, [
      ...[id, operation, actor, installationId, restoreEpoch, liveId, targetId],
      ...[snapshotId, settingsId, contextId, draftSeq, caseIds, lifetimeMs],
    ]),
  );
  return (rows as [{ readonly expiresAt: number }])[0].expiresAt;
}

/** The clock is read once, so that a review which is answered and was not used had not expired at `now`. */
const readRow = `WITH clock AS MATERIALIZED (SELECT ${nowMs} AS now), review AS (
  SELECT *, (SELECT id FROM quasit_activation WHERE review_id = saved.id) AS used_by FROM quasit_review AS saved
  WHERE id = $1 AND actor = $2)
SELECT id, operation, actor, installation_id AS "installationId", restore_epoch AS "restoreEpoch",
  live_activation AS "liveId", target_activation AS "targetId", snapshot_id AS "snapshotId",
  settings_id AS "settingsId", context_id AS "contextId", draft_seq AS "draftSeq", case_ids AS "caseIds",
  expires_at::float8 AS "expiresAt", now::float8 AS now, validation_id AS "validationId", basis, acknowledged,
  used_by AS "activationId"
FROM review, clock WHERE expires_at > now OR used_by IS NOT NULL`;

interface Row extends Omit<StoredReview, "draftSeq" | "finished"> {
  readonly draftSeq: string | null;
  readonly basis: Uint8Array | null;
}

/**
 * Nothing for a review that never was, is over or is another actor's, and no word of which of these it is. One by which
 * something became live is never over.
 */
export async function readReview(db: Queryable, id: string, actor: string): Promise<StoredReview | undefined> {
  validText(id, actor);
  const [row] = (await guarded(db.query(readRow, [id, actor]))).rows as Row[];
  if (!row) {
    return undefined;
  }
  const { draftSeq, basis, ...review } = row;
  const { validationId } = review;
  return {
    ...review,
    draftSeq: draftSeq === null ? null : BigInt(draftSeq),
    finished: validationId !== null && basis !== null ? { validationId, basis } : null,
  };
}

/** Delete the reviews that are over, but for those by which something became live. `session` holds the lock here too. */
export async function removeExpiredReviews(session: Queryable) {
  await guarded(
    session.query(`DELETE FROM quasit_review AS review WHERE expires_at <= ${nowMs}
      AND NOT EXISTS (SELECT FROM quasit_activation WHERE review_id = review.id)`),
  );
}

/** What an activation made live, with what it takes to compare it. */
export interface ActivatedCode {
  readonly snapshotId: string;
  readonly membershipDigest: string;
  readonly settingsId: string;
  readonly settingsDigest: string;
}

const readActivated = `SELECT snapshot.id AS "snapshotId", snapshot.membership_digest AS "membershipDigest",
  settings.id AS "settingsId", settings.digest AS "settingsDigest"
FROM quasit_activation AS activation JOIN quasit_snapshot AS snapshot ON snapshot.id = activation.snapshot_id
JOIN quasit_settings_version AS settings ON settings.id = activation.settings_id WHERE activation.id = $1`;

/** Nothing if there never was such an activation. */
export async function activatedCode(db: Queryable, activationId: string): Promise<ActivatedCode | undefined> {
  validText(activationId);
  const { rows } = await guarded(db.query(readActivated, [activationId]));
  return rows[0] as ActivatedCode | undefined;
}

const readMembers = `SELECT membership_digest AS "membershipDigest", ARRAY(
    SELECT case_id FROM quasit_snapshot_case WHERE snapshot_id = saved.id AND case_id = ANY($2::text[])
  ) AS "caseIds"
FROM quasit_snapshot AS saved WHERE id = $1`;

/** The digest of a stored snapshot, and those of the cases that it has. */
export async function candidateMembers(db: Queryable, snapshotId: string, caseIds: readonly string[]) {
  const { rows } = await guarded(db.query(readMembers, [snapshotId, caseIds]));
  return rows[0] as { readonly membershipDigest: string; readonly caseIds: readonly string[] };
}

const keepRow = `UPDATE quasit_review SET validation_id = $3
WHERE id = $1 AND basis IS NULL AND validation_id IS NOT DISTINCT FROM $2`;

/**
 * Keep the evidence of a check for a review that is not finished, in the place of `replaced`, which no longer holds.
 * Nothing is written if the review is over or finished, or has other evidence by now. `session` holds the lock.
 */
export async function keepValidation(session: Queryable, id: string, replaced: string | null, validationId: string) {
  await guarded(session.query(keepRow, [id, replaced, validationId]));
}

const finishRow = `UPDATE quasit_review SET validation_id = $2, basis = $3, expires_at = $4
WHERE id = $1 AND basis IS NULL`;

/** Give a review that is not finished its evidence and its basis, once and for all. `session` holds the lock. */
export async function finishReview(
  session: Queryable,
  id: string,
  { validationId, basis, expiresAt }: NonNullable<StoredReview["finished"]> & { readonly expiresAt: number },
) {
  const { rowCount } = await guarded(session.query(finishRow, [id, validationId, basis, expiresAt]));
  if (rowCount !== 1) {
    throw new QuasitError(codes.internal, "The review is not there to be finished");
  }
}

const acknowledgeRow = `UPDATE quasit_review SET acknowledged = ARRAY(
  SELECT unnest(acknowledged) UNION SELECT unnest($2::text[]) ORDER BY 1)
WHERE id = $1 RETURNING acknowledged`;

/** Add to what the actor accepted, and answer all of it. `session` holds the lock. */
export async function acknowledgeItems(session: Queryable, id: string, items: readonly string[]) {
  const { rows } = await guarded(session.query(acknowledgeRow, [id, items]));
  return (rows as [Pick<StoredReview, "acknowledged">])[0].acknowledged;
}
