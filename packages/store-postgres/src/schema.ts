import type { Queryable } from "./queryable.js";

/**
 * Events, trigger states and key-value entries are JSON text, not jsonb, which would reject a NUL character in a
 * string, reorder keys and normalise numbers. Every statement is idempotent. There is no migration runner yet, so a
 * column added to an existing table is added by its own statement, which a database created before it still runs.
 * That statement alters the table only when the column is missing: `ADD COLUMN IF NOT EXISTS` takes an access
 * exclusive lock even when the column exists, so start-up would wait on any open transaction that has read the table.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_runs (
  run_id text PRIMARY KEY,
  task text NOT NULL,
  started_at double precision NOT NULL,
  outcome text CHECK (outcome IN ('succeeded', 'failed', 'cancelled')),
  interrupted boolean NOT NULL DEFAULT false,
  events integer NOT NULL DEFAULT 0
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'quasit_runs'::regclass
                 AND attname = 'commit' AND NOT attisdropped)
  THEN ALTER TABLE quasit_runs ADD COLUMN commit text; END IF;
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'quasit_runs'::regclass
                 AND attname = 'test' AND NOT attisdropped)
  THEN ALTER TABLE quasit_runs ADD COLUMN test boolean NOT NULL DEFAULT false; END IF;
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'quasit_runs'::regclass
                 AND attname = 'overlay_digest' AND NOT attisdropped)
  THEN ALTER TABLE quasit_runs ADD COLUMN overlay_digest text; END IF;
END $$;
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
CREATE TABLE IF NOT EXISTS quasit_kv (
  namespace text NOT NULL,
  key text NOT NULL,
  value text NOT NULL,
  expires_at double precision,
  PRIMARY KEY (namespace, key)
);
`;

/** One simple query, so Postgres applies it in one implicit transaction. Not safe to race without the lock. */
export async function applySchema(db: Queryable) {
  await db.query(schema);
}
