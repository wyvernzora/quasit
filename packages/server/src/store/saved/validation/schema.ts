import type { Queryable } from "../../queryable.js";

/**
 * Who makes a check now, and what the last check of a draft found.
 *
 * An attempt holds its key, a digest of what was asked for, by an ID until a time of the database, in epoch
 * milliseconds. The digest of its subject covers all that was read for it. The row goes when the attempt ends, or with
 * the first decision that finds it has run out. Until then it keeps its snapshot, so whoever deletes snapshots locks
 * the workspace and then removes the expired attempts first, as the expired pins.
 *
 * The feedback is of one draft, by its sequence, and is replaced by that of a later check. It covers the tasks in both
 * lists, or every task where both are null, and is no proof that anything is valid. It keeps its snapshot until it is
 * replaced. Its key needs no index, since there is a single row.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_check_attempt (
  request_key text PRIMARY KEY,
  attempt_id text NOT NULL UNIQUE,
  snapshot_id text NOT NULL REFERENCES quasit_snapshot,
  subject_digest text NOT NULL,
  expires_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS quasit_check_attempt_snapshot ON quasit_check_attempt (snapshot_id);
CREATE TABLE IF NOT EXISTS quasit_draft_feedback (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  attempt_id text NOT NULL,
  snapshot_id text NOT NULL REFERENCES quasit_snapshot,
  context_id text NOT NULL,
  draft_seq bigint NOT NULL CHECK (draft_seq > 0),
  changed_tasks text[],
  caller_tasks text[],
  report bytea NOT NULL CHECK (octet_length(report) <= 16777216),
  CHECK ((changed_tasks IS NULL) = (caller_tasks IS NULL))
);
`;

/** After the schema of the saved tables. One simple query, as that one. */
export async function applyCheckSchema(db: Queryable) {
  await db.query(schema);
}
