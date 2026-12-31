import type { Queryable } from "../../queryable.js";

/**
 * When each thing in the draft last changed.
 *
 * The identity of a change is JSON text, `wholeDraft` or one that `stampChanges` writes. It is kept for a thing that is
 * gone and for a name that nothing has any more, since that is what a later command has to be told. The sequence is that
 * of the draft which the change made.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_draft_change (
  identity text PRIMARY KEY,
  draft_seq bigint NOT NULL CHECK (draft_seq > 0)
);
`;

/** After the schema of the saved tables. One simple query, as that one. */
export async function applyDraftSchema(db: Queryable) {
  await db.query(schema);
}
