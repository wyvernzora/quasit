import type { Queryable } from "../queryable.js";

/**
 * How far each source of an automation was read, and every poll that was reserved, until it is old.
 *
 * A cursor belongs to the stream that its row is bound to, by the activation whose settings and tasks gave the evidence
 * of it. A cursor that is NULL is none, and one that holds an encoded null is the null that a source returned. The
 * revision goes up with every change but that of last_poll_at.
 *
 * A poll without a disposition is undecided, and an automation has one at most. That one is decided does not say that
 * nothing of it runs any more: only its segment in quasit_workflow_occupancy says that it still holds the automation.
 * Whoever asked for one has a receipt, whose ID goes with the receipt and whose epoch stays. The ID of the run that an
 * admitted one started stays when the run is gone.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_cursor (
  workflow_id text NOT NULL REFERENCES quasit_workflow_guard,
  source_id text NOT NULL,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  activation_id text NOT NULL REFERENCES quasit_activation,
  stream bytea NOT NULL,
  cursor bytea,
  last_poll_at double precision,
  PRIMARY KEY (workflow_id, source_id)
);
CREATE INDEX IF NOT EXISTS quasit_cursor_activation ON quasit_cursor (activation_id);
CREATE TABLE IF NOT EXISTS quasit_poll_attempt (
  decision_id text PRIMARY KEY,
  reservation text NOT NULL UNIQUE,
  workflow_id text NOT NULL,
  source_id text NOT NULL,
  target_id text NOT NULL,
  origin text NOT NULL CHECK (origin IN ('timer', 'request')),
  activation_id text NOT NULL REFERENCES quasit_activation,
  action_generation bigint NOT NULL CHECK (action_generation > 0),
  timer_generation bigint CHECK (timer_generation > 0),
  binding text NOT NULL,
  stream bytea NOT NULL,
  cursor_revision bigint NOT NULL CHECK (cursor_revision >= 0),
  owner_generation bigint NOT NULL CHECK (owner_generation >= 0),
  restore_epoch bigint,
  request_id text,
  reserved_at double precision NOT NULL,
  stop_requested boolean NOT NULL DEFAULT false,
  disposition text CHECK (disposition IN
    ('failed', 'interrupted', 'cancelled', 'superseded', 'busy', 'empty', 'refused', 'admitted')),
  decided_at double precision,
  reason text,
  run_id text UNIQUE,
  CONSTRAINT quasit_poll_attempt_has_timer CHECK ((origin = 'timer') = (timer_generation IS NOT NULL)),
  CONSTRAINT quasit_poll_attempt_has_epoch CHECK ((origin = 'request') = (restore_epoch IS NOT NULL)),
  CONSTRAINT quasit_poll_attempt_has_request CHECK (request_id IS NULL OR restore_epoch IS NOT NULL),
  CONSTRAINT quasit_poll_attempt_has_end CHECK ((disposition IS NULL) = (decided_at IS NULL)),
  CONSTRAINT quasit_poll_attempt_has_reason
    CHECK ((coalesce(disposition, '') IN ('failed', 'refused')) = (reason IS NOT NULL)),
  CONSTRAINT quasit_poll_attempt_has_run CHECK ((coalesce(disposition, '') = 'admitted') = (run_id IS NOT NULL)),
  UNIQUE (restore_epoch, request_id),
  FOREIGN KEY (workflow_id, source_id) REFERENCES quasit_cursor,
  FOREIGN KEY (restore_epoch, request_id) REFERENCES quasit_command_receipt ON DELETE SET NULL (request_id)
);
CREATE INDEX IF NOT EXISTS quasit_poll_attempt_cursor ON quasit_poll_attempt (workflow_id, source_id);
CREATE INDEX IF NOT EXISTS quasit_poll_attempt_activation ON quasit_poll_attempt (activation_id);
CREATE INDEX IF NOT EXISTS quasit_poll_attempt_timer
  ON quasit_poll_attempt (workflow_id, timer_generation, reserved_at)
  WHERE timer_generation IS NOT NULL AND disposition IS DISTINCT FROM 'cancelled';
CREATE UNIQUE INDEX IF NOT EXISTS quasit_poll_attempt_running ON quasit_poll_attempt (workflow_id)
  WHERE disposition IS NULL;
CREATE INDEX IF NOT EXISTS quasit_poll_attempt_decided ON quasit_poll_attempt (decided_at)
  WHERE decided_at IS NOT NULL AND request_id IS NULL;
`;

/** One simple query, so Postgres applies it in one implicit transaction if the caller has none. */
export async function applyPollSchema(db: Queryable) {
  await db.query(schema);
}
