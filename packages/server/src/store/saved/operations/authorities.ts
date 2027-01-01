import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

import type { AuthorityKey } from "./generations.js";

/** One count of `quasit_authority`. It is text, as Postgres has a `bigint`. */
export interface AuthorityRow extends AuthorityKey {
  readonly generation: string;
  /** Whatever had this generation or an earlier one gives no access. */
  readonly revoked: boolean;
}

const readRows = `SELECT kind, subject_id AS "subjectId", generation, revoked FROM quasit_authority
WHERE (kind, subject_id) IN (SELECT * FROM unnest($1::text[], $2::text[]))`;

/** The counts that there are of these. It locks none, so only a decision is sure that they still hold at its end. */
export async function authorityRows(db: Queryable, keys: readonly AuthorityKey[]): Promise<readonly AuthorityRow[]> {
  const values = [keys.map(({ kind }) => kind), keys.map(({ subjectId }) => subjectId)];
  return (await guarded(db.query(readRows, values))).rows as AuthorityRow[];
}
