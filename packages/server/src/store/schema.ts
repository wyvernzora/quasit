import { cancellationTable } from "./cancellation/store.js";
import { interruptionReasons } from "./interruptions/store.js";
import { leaseAcquisitionSchema } from "./leases/acquisition.js";
import type { Queryable } from "./queryable.js";

/**
 * Events, trigger states, key-value entries and task revisions are JSON text, not jsonb, which would reject a NUL
 * character in a string, reorder keys and normalise numbers. Every statement is idempotent.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_runs (
  run_id text PRIMARY KEY,
  task text NOT NULL,
  started_at double precision NOT NULL,
  outcome text CHECK (outcome IN ('succeeded', 'failed', 'cancelled')),
  ended_at double precision,
  interrupted boolean NOT NULL DEFAULT false,
  events integer NOT NULL DEFAULT 0,
  commit text,
  test boolean NOT NULL DEFAULT false,
  overlay_digest text,
  workflow_id text,
  workflow_name text,
  origin text,
  failed_run text
);
CREATE INDEX IF NOT EXISTS quasit_runs_newest ON quasit_runs (started_at DESC, run_id DESC);
CREATE TABLE IF NOT EXISTS quasit_run_events (
  run_id text NOT NULL REFERENCES quasit_runs ON DELETE CASCADE,
  seq integer NOT NULL,
  event text NOT NULL,
  PRIMARY KEY (run_id, seq)
);
CREATE TABLE IF NOT EXISTS quasit_trigger_states (
  trigger_id text PRIMARY KEY,
  state text NOT NULL
);
CREATE TABLE IF NOT EXISTS quasit_leases (
  key text PRIMARY KEY,
  expires_at double precision NOT NULL
);
${leaseAcquisitionSchema};
CREATE TABLE IF NOT EXISTS quasit_kv (
  namespace text NOT NULL,
  key text NOT NULL,
  value text NOT NULL,
  expires_at double precision,
  PRIMARY KEY (namespace, key)
);
CREATE TABLE IF NOT EXISTS quasit_secrets (
  name text PRIMARY KEY,
  value text NOT NULL,
  updated_at double precision NOT NULL
);
CREATE TABLE IF NOT EXISTS quasit_task_revisions (
  revision text PRIMARY KEY,
  task text NOT NULL
);
CREATE TABLE IF NOT EXISTS quasit_run_interruption (
  run_id text PRIMARY KEY,
  detected_at double precision NOT NULL,
  reason text NOT NULL CHECK (reason IN (${interruptionReasons.map(reason => `'${reason}'`).join(", ")})),
  position integer NOT NULL CHECK (position >= 0),
  path text NOT NULL,
  count integer NOT NULL CHECK (count > 0)
);
${cancellationTable}`;

/** One simple query, so Postgres applies it in one implicit transaction. Not safe to race without the lock. */
export async function applySchema(db: Queryable) {
  await db.query(schema);
}
