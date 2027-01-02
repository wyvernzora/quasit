import type { Queryable } from "../../queryable.js";

/**
 * When each thing in the draft last changed, and the one check of the draft that nobody has finished.
 *
 * The identity of a change is JSON text, `wholeDraft` or one that `stampChanges` writes. It is kept for a thing that is
 * gone and for the name of a case that none has any more, since that is what a later command has to be told. The
 * sequence is that of the draft which the change made.
 *
 * The check is of the newest draft alone. What it covers includes the tasks of the checks it replaced. Null in both
 * lists stands for every task.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_draft_change (
  identity text PRIMARY KEY,
  draft_seq bigint NOT NULL CHECK (draft_seq > 0)
);
CREATE TABLE IF NOT EXISTS quasit_draft_check (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  snapshot_id text NOT NULL REFERENCES quasit_snapshot,
  context_id text NOT NULL,
  draft_seq bigint NOT NULL CHECK (draft_seq > 0),
  changed_tasks text[],
  caller_tasks text[],
  CHECK ((changed_tasks IS NULL) = (caller_tasks IS NULL))
);
`;

/** After the schema of the saved tables. One simple query, as that one. */
export async function applyDraftSchema(db: Queryable) {
  await db.query(schema);
}
