import type { Queryable } from "../../queryable.js";

/**
 * What came of preparing each task version, and who is preparing one. An outcome is written once for the version and the
 * ABI it was prepared for, and never changed: a product with its digest, or the diagnostic that its author gets.
 *
 * An attempt is claimed by an ID until a time. One that nobody claims says how often in a row the preparation failed,
 * why it did last, and from when on it may be tried again. Times are the database's, in epoch milliseconds.
 *
 * Both go with the version, so they keep none that nothing else needs. Whoever deletes a task version takes the lock of
 * the workspace first, since a delete that does not can deadlock with a decision that stores an outcome of it.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_task_outcome (
  version_id text NOT NULL REFERENCES quasit_task_version ON DELETE CASCADE,
  abi text NOT NULL,
  authored_digest text NOT NULL,
  product bytea CHECK (octet_length(product) <= 16777216),
  product_digest text,
  diagnostic bytea CHECK (octet_length(diagnostic) <= 65536),
  PRIMARY KEY (version_id, abi),
  CHECK ((product IS NULL) = (product_digest IS NULL)),
  CHECK ((product IS NULL) <> (diagnostic IS NULL))
);
CREATE TABLE IF NOT EXISTS quasit_task_attempt (
  version_id text NOT NULL REFERENCES quasit_task_version ON DELETE CASCADE,
  abi text NOT NULL,
  attempt_id text,
  expires_at bigint,
  failures integer NOT NULL CHECK (failures >= 0),
  reason text,
  retry_at bigint,
  PRIMARY KEY (version_id, abi),
  CHECK ((attempt_id IS NULL) = (expires_at IS NULL)),
  CHECK (attempt_id IS NULL OR retry_at IS NULL),
  CHECK ((failures = 0) = (reason IS NULL))
);
`;

/** After the schema of the saved tables. One simple query, as that one. */
export async function applyProductsSchema(db: Queryable) {
  await db.query(schema);
}
