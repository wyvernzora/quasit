import type { Digest } from "../../../saved/identity/ids.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** A check that was accepted for a publication, and the digest of the products that it was of. */
export interface AcceptedCheck {
  readonly validationId: string;
  readonly productsDigest: Digest;
}

const readAccepted = `SELECT validation_id AS "validationId", encode(products_digest, 'hex') AS "productsDigest"
FROM quasit_abi_recheck WHERE publication_id = $1`;

/** Every check that was accepted for the publication or the rollback, in the order of the digests. */
export async function acceptedChecks(db: Queryable, publicationId: string): Promise<readonly AcceptedCheck[]> {
  const { rows } = await guarded(db.query(`${readAccepted} ORDER BY products_digest`, [publicationId]));
  return rows as AcceptedCheck[];
}

const insertRow = `INSERT INTO quasit_abi_recheck
  (publication_id, cause, snapshot_id, products_digest, validation_id, settings_id)
SELECT published.id, published.cause, published.snapshot_id, decode($2, 'hex'), checked.id, checked.settings_id
FROM quasit_activation AS published, quasit_validation AS checked WHERE published.id = $1 AND checked.id = $3
ON CONFLICT (publication_id, products_digest) DO NOTHING`;

/**
 * Accept the check for the publication, unless another one of the same products was before, and answer the ID of the one
 * that is accepted. `session` holds the lock of the workspace.
 */
export async function acceptCheck(
  session: Queryable,
  publicationId: string,
  { validationId, productsDigest }: AcceptedCheck,
): Promise<string> {
  await guarded(session.query(insertRow, [publicationId, productsDigest, validationId]));
  const sql = `${readAccepted} AND products_digest = decode($2, 'hex')`;
  const { rows } = await guarded(session.query(sql, [publicationId, productsDigest]));
  return (rows as [AcceptedCheck])[0].validationId;
}

const readAcknowledged = `SELECT review.acknowledged FROM quasit_activation AS published
JOIN quasit_review AS review ON review.id = published.review_id WHERE published.id = $1`;

/** What was accepted of what the review of the publication required. It never changes once that is stored. */
export async function acknowledgedFor(db: Queryable, publicationId: string): Promise<ReadonlySet<string>> {
  const { rows } = await guarded(db.query(readAcknowledged, [publicationId]));
  return new Set((rows as { readonly acknowledged: readonly string[] }[])[0]?.acknowledged);
}
