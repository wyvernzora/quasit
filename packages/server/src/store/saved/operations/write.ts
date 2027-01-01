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

/** An activation by an operator, which follows the one that is live and has its snapshot. */
export interface OperationActivation extends ActivatedPair {
  readonly seq: bigint;
  readonly predecessorId: string;
  readonly actor: string;
  readonly activatedAt: number;
  readonly evidence: OperationEvidence;
}

const insertValidation = `INSERT INTO quasit_validation (id, snapshot_id, settings_id, scope, evidence, expires_at)
VALUES ($1, $2, $3, 'operation', $4, $5)`;

const insertActivation = `INSERT INTO quasit_activation
  (id, seq, predecessor, snapshot_id, settings_id, validation_id, cause, actor, activated_at)
OVERRIDING SYSTEM VALUE
SELECT $1, $2, before.seq, $3, $4, $5, 'operation', $6, $7 FROM quasit_activation AS before WHERE before.id = $8`;

/** `session` holds the lock of the workspace, whose live activation is the predecessor. */
export async function appendOperation(session: Queryable, activation: OperationActivation) {
  const { activationId, seq, snapshotId, settingsId, evidence, actor, activatedAt, predecessorId } = activation;
  const { validationId, bytes, expiresAt } = evidence;
  await guarded(session.query(insertValidation, [validationId, snapshotId, settingsId, bytes, expiresAt]));
  const pair = [snapshotId, settingsId, validationId];
  const values = [activationId, String(seq), ...pair, actor, activatedAt, predecessorId];
  await guarded(session.query(insertActivation, values));
}
