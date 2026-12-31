import type { Queryable } from "../../queryable.js";

/**
 * Who makes a check now.
 *
 * An attempt holds its key, a digest of what was asked for, by an ID until a time of the database, in epoch
 * milliseconds. The digest of its subject covers all that was read for it. The row goes when the attempt ends, or with
 * the first decision that finds it has run out. Until then it keeps its snapshot, so whoever deletes snapshots locks
 * the workspace and then removes the expired attempts first, as the expired pins.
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
`;

/** After the schema of the saved tables. One simple query, as that one. */
export async function applyCheckSchema(db: Queryable) {
  await db.query(schema);
}
