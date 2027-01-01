import type { Queryable } from "../queryable.js";

import { reviewTable } from "./reviews/schema.js";

/**
 * Saved tasks and cases, the sets that hold them, and which set and settings are in force. Every row but the head and
 * a review is written once and never changed. An ID is opaque text that says nothing of the content, a digest is text
 * that the caller computed, and authored content is bytes, so that it reads back exactly. Every statement is
 * idempotent.
 *
 * A foreign key repeats columns of the row it names where the two must agree on them, so the unique keys that begin
 * with a primary key are there to be referenced. Each key that references a row has an index, since whatever deletes
 * the row looks for it. Only the two of the head have none, which is a single row.
 *
 * Nothing here refuses that a member of a snapshot is added, replaced or removed later, even of one that is validated
 * and live. Whoever saves a snapshot inserts it with all its members in one transaction, and changes none after.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_task_version (
  id text PRIMARY KEY,
  task_id text NOT NULL,
  name text NOT NULL,
  driver text NOT NULL,
  authored bytea NOT NULL,
  authored_digest text NOT NULL,
  UNIQUE (id, task_id, name)
);
CREATE TABLE IF NOT EXISTS quasit_case_version (
  id text PRIMARY KEY,
  case_id text NOT NULL,
  task_id text NOT NULL,
  authored bytea NOT NULL,
  digest text NOT NULL,
  UNIQUE (id, case_id, task_id)
);
CREATE TABLE IF NOT EXISTS quasit_snapshot (
  id text PRIMARY KEY,
  membership_digest text NOT NULL
);
CREATE TABLE IF NOT EXISTS quasit_snapshot_task (
  snapshot_id text NOT NULL REFERENCES quasit_snapshot ON DELETE CASCADE,
  task_id text NOT NULL,
  version_id text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (snapshot_id, task_id),
  UNIQUE (snapshot_id, name),
  FOREIGN KEY (version_id, task_id, name) REFERENCES quasit_task_version (id, task_id, name)
);
CREATE INDEX IF NOT EXISTS quasit_snapshot_task_version ON quasit_snapshot_task (version_id);
CREATE TABLE IF NOT EXISTS quasit_snapshot_case (
  snapshot_id text NOT NULL,
  task_id text NOT NULL,
  case_id text NOT NULL,
  version_id text NOT NULL,
  PRIMARY KEY (snapshot_id, case_id),
  FOREIGN KEY (snapshot_id, task_id) REFERENCES quasit_snapshot_task ON DELETE CASCADE,
  FOREIGN KEY (version_id, case_id, task_id) REFERENCES quasit_case_version (id, case_id, task_id)
);
CREATE INDEX IF NOT EXISTS quasit_snapshot_case_task ON quasit_snapshot_case (snapshot_id, task_id);
CREATE INDEX IF NOT EXISTS quasit_snapshot_case_version ON quasit_snapshot_case (version_id);
CREATE TABLE IF NOT EXISTS quasit_settings_version (
  id text PRIMARY KEY,
  policy bytea NOT NULL,
  digest text NOT NULL
);
-- Only completed ones. The scope is all of the snapshot, no more than what one test reaches, or no more than one change
-- of the settings beside a snapshot that is live, which says nothing of its tasks as a whole. The evidence says until
-- when it allows new decisions, and expires_at repeats it in epoch milliseconds of the database's clock, so that expired
-- evidence is found without reading it. Only the empty evidence that an installation starts with has none.
CREATE TABLE IF NOT EXISTS quasit_validation (
  id text PRIMARY KEY,
  snapshot_id text NOT NULL REFERENCES quasit_snapshot,
  settings_id text NOT NULL REFERENCES quasit_settings_version,
  scope text NOT NULL CHECK (scope IN ('full', 'test', 'operation')),
  evidence bytea NOT NULL,
  expires_at bigint,
  CONSTRAINT quasit_validation_has_expiry CHECK ((expires_at IS NULL) = (octet_length(evidence) = 0)),
  UNIQUE (id, snapshot_id, settings_id, scope)
);
CREATE INDEX IF NOT EXISTS quasit_validation_snapshot ON quasit_validation (snapshot_id);
CREATE INDEX IF NOT EXISTS quasit_validation_settings ON quasit_validation (settings_id);
CREATE INDEX IF NOT EXISTS quasit_validation_expiry ON quasit_validation (expires_at);
${reviewTable}
-- One line of history: a single first activation, and at most one successor of each. A predecessor is the seq of the
-- activation before, which is always lower, so that not even rows of one statement can name each other in a loop. The
-- cause decides which scope its validation must have, so that evidence of one change of the settings is never taken for
-- a check of the tasks. An installation starts by nobody's order, and everything after that has an actor. Other code
-- becomes live by its own finished review alone, which is of the same actor, snapshot, settings and evidence.
CREATE TABLE IF NOT EXISTS quasit_activation (
  id text PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  predecessor bigint REFERENCES quasit_activation (seq) CHECK (predecessor < seq),
  snapshot_id text NOT NULL REFERENCES quasit_snapshot,
  settings_id text NOT NULL REFERENCES quasit_settings_version,
  validation_id text NOT NULL,
  cause text NOT NULL CHECK (cause IN ('start', 'publication', 'rollback', 'operation')),
  actor text,
  validation_scope text NOT NULL
    GENERATED ALWAYS AS (CASE cause WHEN 'operation' THEN 'operation' ELSE 'full' END) STORED,
  activated_at double precision NOT NULL DEFAULT extract(epoch FROM now()) * 1000,
  review_id text UNIQUE,
  message text,
  CONSTRAINT quasit_activation_has_actor CHECK ((actor IS NULL) = (cause = 'start') AND actor <> ''),
  CONSTRAINT quasit_activation_starts_once CHECK ((predecessor IS NULL) = (cause = 'start')),
  CONSTRAINT quasit_activation_is_reviewed CHECK ((review_id IS NOT NULL) = (cause IN ('publication', 'rollback'))),
  CONSTRAINT quasit_activation_has_message CHECK ((message IS NOT NULL) = (cause IN ('publication', 'rollback'))),
  UNIQUE NULLS NOT DISTINCT (predecessor),
  UNIQUE (id, snapshot_id, cause),
  FOREIGN KEY (validation_id, snapshot_id, settings_id, validation_scope)
    REFERENCES quasit_validation (id, snapshot_id, settings_id, scope),
  FOREIGN KEY (review_id, cause, actor, snapshot_id, settings_id, validation_id)
    REFERENCES quasit_review (id, operation, actor, snapshot_id, settings_id, finished_validation_id)
);
CREATE INDEX IF NOT EXISTS quasit_activation_snapshot ON quasit_activation (snapshot_id);
CREATE INDEX IF NOT EXISTS quasit_activation_settings ON quasit_activation (settings_id);
CREATE INDEX IF NOT EXISTS quasit_activation_validation ON quasit_activation (validation_id);
CREATE TABLE IF NOT EXISTS quasit_workspace (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  installation_id text NOT NULL,
  restore_epoch bigint NOT NULL DEFAULT 0 CHECK (restore_epoch >= 0),
  draft_snapshot text NOT NULL REFERENCES quasit_snapshot,
  draft_seq bigint NOT NULL DEFAULT 0 CHECK (draft_seq >= 0),
  code_seq bigint NOT NULL DEFAULT 0 CHECK (code_seq >= 0),
  live_activation text NOT NULL REFERENCES quasit_activation,
  visible_seq bigint NOT NULL DEFAULT 0 CHECK (visible_seq >= 0),
  owner_generation bigint NOT NULL DEFAULT 0 CHECK (owner_generation >= 0)
);
`;

/** One simple query, so Postgres applies it in one implicit transaction if the caller has none. */
export async function applySavedSchema(db: Queryable) {
  await db.query(schema);
}
