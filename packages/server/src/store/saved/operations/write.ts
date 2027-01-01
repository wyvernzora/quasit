import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

import type { ActivatedPair, SettingsRow } from "./live.js";

/**
 * The number of an activation that is still to be appended. One that never is leaves a gap. Nothing is known by it
 * before the activation is stored, so it needs no lock.
 */
export async function reserveActivation(db: Queryable): Promise<bigint> {
  const sql = "SELECT nextval(pg_get_serial_sequence('quasit_activation', 'seq')) AS seq";
  const { rows } = await guarded(db.query(sql));
  return BigInt((rows as { readonly seq: string }[])[0]?.seq ?? 0);
}

export async function insertSettings(session: Queryable, { id, bytes, digest }: SettingsRow) {
  const sql = "INSERT INTO quasit_settings_version (id, policy, digest) VALUES ($1, $2, $3)";
  await guarded(session.query(sql, [id, bytes, digest]));
}

/** What one change of the settings was decided by, in bytes that only the code of operations reads. */
export interface OperationEvidence {
  readonly validationId: string;
  readonly bytes: Uint8Array;
  readonly expiresAt: number;
}

/** An activation that follows the one that is live. */
interface Activation extends ActivatedPair {
  readonly seq: bigint;
  readonly predecessorId: string;
  readonly actor: string;
  readonly activatedAt: number;
}

/** An activation by an operator, which has the snapshot that was live. */
export interface OperationActivation extends Activation {
  readonly evidence: OperationEvidence;
}

/** An activation of other code, beside the settings that were live, by the evidence that its review was finished with. */
export interface ReviewedActivation extends Activation {
  readonly cause: "publication" | "rollback";
  readonly validationId: string;
  readonly reviewId: string;
  readonly message: string;
}

const insertValidation = `INSERT INTO quasit_validation (id, snapshot_id, settings_id, scope, evidence, expires_at)
VALUES ($1, $2, $3, 'operation', $4, $5)`;

const insertRow = `INSERT INTO quasit_activation
  (id, seq, predecessor, snapshot_id, settings_id, validation_id, cause, actor, activated_at, review_id, message)
OVERRIDING SYSTEM VALUE
SELECT $1, $2, before.seq, $3, $4, $5, $6, $7, $8, $9, $10 FROM quasit_activation AS before WHERE before.id = $11`;

/** What the cause of an activation brings with it. */
type Reason = Pick<ReviewedActivation, "validationId"> & {
  readonly cause: ReviewedActivation["cause"] | "operation";
  readonly reviewId: string | null;
  readonly message: string | null;
};

async function insertActivation(session: Queryable, activation: Activation, reason: Reason) {
  const { activationId, seq, snapshotId, settingsId, actor, activatedAt, predecessorId } = activation;
  const { validationId, cause, reviewId, message } = reason;
  const pair = [snapshotId, settingsId, validationId];
  const values = [activationId, String(seq), ...pair, cause, actor, activatedAt, reviewId, message, predecessorId];
  await guarded(session.query(insertRow, values));
}

/** `session` holds the lock of the workspace, whose live activation is the predecessor, here and below. */
export async function appendOperation(session: Queryable, activation: OperationActivation) {
  const { snapshotId, settingsId, evidence } = activation;
  const { validationId, bytes, expiresAt } = evidence;
  await guarded(session.query(insertValidation, [validationId, snapshotId, settingsId, bytes, expiresAt]));
  await insertActivation(session, activation, { validationId, cause: "operation", reviewId: null, message: null });
}

/** The database refuses it unless the review was finished with just this. */
export const appendReviewed = (session: Queryable, activation: ReviewedActivation) =>
  insertActivation(session, activation, activation);
