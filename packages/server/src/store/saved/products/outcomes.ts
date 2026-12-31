import { codes, QuasitError } from "@quasit/core";

import type { Digest } from "../../../saved/identity/ids.js";
import { decodeProduct, type Product } from "../../../saved/prepare/product.js";
import type { OutcomeContent, OutcomeKey } from "../../../saved/prepare/stored-outcome.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** Nothing for a version that is gone or is not the one that was prepared. */
const insertContent = `INSERT INTO quasit_task_outcome
  (version_id, abi, authored_digest, product, product_digest, diagnostic)
SELECT id, $2, authored_digest, $5::bytea, $6::text, $7::bytea FROM quasit_task_version
WHERE id = $1 AND authored_digest = $3 AND driver = $4
ON CONFLICT (version_id, abi) DO NOTHING`;

/** Compared where they are, so that no product is read while others wait. */
const compareContent = `SELECT authored_digest = $3 AND product IS NOT DISTINCT FROM $4::bytea
  AND product_digest IS NOT DISTINCT FROM $5 AND diagnostic IS NOT DISTINCT FROM $6::bytea AS "isSame"
FROM quasit_task_outcome WHERE version_id = $1 AND abi = $2`;

const valuesOf = ({ product, productDigest, diagnostic }: OutcomeContent) => [product, productDigest, diagnostic];

/** Store the outcome, unless there is one. Answers whether it was stored. `session` holds the lock of the workspace. */
export async function insertOutcome(session: Queryable, key: OutcomeKey, content: OutcomeContent) {
  const { versionId, abi, authoredDigest, driver } = key;
  const values = [versionId, abi, authoredDigest, driver, ...valuesOf(content)];
  return (await guarded(session.query(insertContent, values))).rowCount === 1;
}

/** Whether this outcome is the stored one. Rejects if another is, since a version has one for each ABI. */
export async function isStoredOutcome(db: Queryable, key: OutcomeKey, content: OutcomeContent) {
  const values = [key.versionId, key.abi, key.authoredDigest, ...valuesOf(content)];
  const [stored] = (await guarded(db.query(compareContent, values))).rows as { readonly isSame: boolean }[];
  if (stored && !stored.isSame) {
    throw new QuasitError(codes.internal, "A saved task was prepared with another result before");
  }
  return stored !== undefined;
}

const readContent = `SELECT product, product_digest AS digest FROM quasit_task_outcome
WHERE version_id = $1 AND abi = $2 AND authored_digest = $3 AND product IS NOT NULL`;

/** The stored product, checked and frozen, or nothing if there is none. Rejects for one that is damaged. */
export async function readProduct(db: Queryable, key: OutcomeKey): Promise<Product | undefined> {
  const { versionId, abi, authoredDigest, driver } = key;
  const { rows } = await guarded(db.query(readContent, [versionId, abi, authoredDigest]));
  const [stored] = rows as { readonly product: Uint8Array; readonly digest: Digest }[];
  return stored && decodeProduct(stored.product, { driver, abi, digest: stored.digest });
}
