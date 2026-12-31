import { codes, QuasitError } from "@quasit/core";

import {
  type CheckEvidence,
  type EvidenceCodec,
  type EvidenceRow,
  requireSameSubject,
  storedScopes,
} from "../../../saved/check/run/evidence.js";
import { guarded, validText } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

const maxEvidenceBytes = 16 * 1024 * 1024;

/** The evidence as it is stored. Encode it before a decision. */
export function evidenceBytes(codec: EvidenceCodec, evidence: CheckEvidence): Uint8Array {
  const bytes = codec.encode(evidence);
  // An installation starts with an empty one for its empty set, which must stay the only one.
  if (bytes.length === 0 || bytes.length > maxEvidenceBytes) {
    throw new QuasitError(codes.limit, "The evidence of a check cannot be stored in its length");
  }
  return bytes;
}

const insertRow = `INSERT INTO quasit_validation (id, snapshot_id, settings_id, scope, evidence, expires_at)
VALUES ($1, $2, $3, $4, $5, $6)`;

/** Store evidence once and for all, under the ID of its attempt. `session` holds the lock of the workspace. */
export async function insertEvidence(session: Queryable, evidence: CheckEvidence, bytes: Uint8Array) {
  const { subject, context, expiresAt } = evidence;
  const { attemptId, snapshotId, scope } = subject;
  const values = [attemptId, snapshotId, context.settings.id, storedScopes[scope.kind], bytes, expiresAt];
  await guarded(session.query(insertRow, values));
}

/** A longer one is not read, and one without bytes is of the empty set that an installation starts with. */
const selectRow = `SELECT saved.id, saved.snapshot_id AS "snapshotId", saved.settings_id AS "settingsId", saved.scope,
  saved.expires_at::float8 AS "expiresAt", snapshot.membership_digest AS "membershipDigest",
  CASE WHEN octet_length(saved.evidence) <= ${String(maxEvidenceBytes)} THEN saved.evidence END AS evidence
FROM quasit_validation AS saved JOIN quasit_snapshot AS snapshot ON snapshot.id = saved.snapshot_id
WHERE saved.id = $1 AND octet_length(saved.evidence) > 0`;

/**
 * The evidence of a check, or nothing if there is none. Rejects for one that cannot be read or is of something else than
 * its row says. It never changes, so read it before a decision, which then compares its context and expiry with what
 * is so under the lock.
 */
export async function readEvidence(
  db: Queryable,
  codec: EvidenceCodec,
  validationId: string,
): Promise<CheckEvidence | undefined> {
  validText(validationId);
  const { rows } = await guarded(db.query(selectRow, [validationId]));
  const [row] = rows as (EvidenceRow & { readonly evidence: Uint8Array | null })[];
  if (!row) {
    return undefined;
  }
  if (!row.evidence) {
    throw new QuasitError(codes.internal, "Stored evidence is longer than any that is stored");
  }
  const evidence = codec.decode(row.evidence);
  requireSameSubject(evidence, row);
  return evidence;
}
