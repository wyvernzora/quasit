import { maxSelectorsBytes } from "../../../durable/frames/saved-run/argument.js";
import type { Queryable } from "../../queryable.js";

/**
 * What each run of saved versions was admitted by. The selectors are JSON text as it was written, and each column
 * beside them repeats what a key or a question needs of them. Nothing of a row ever changes but two times, in epoch
 * milliseconds: when it was seen that the run has ended, in the transaction that stored its failure if it has one, and
 * that its deletion is planned, after which the library's rows of the run go before this one does.
 *
 * A row keeps all that the run is proven by: the activation, the settings and the evidence by themselves, and the whole
 * snapshot by the membership of its root. Without an activation the run is a test. Only whoever asked for a run
 * is an actor, who is in no argument, label or log of it.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_run_admission (
  run_id text PRIMARY KEY CHECK (run_id <> ''),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  origin text NOT NULL CHECK (origin IN ('request', 'trigger', 'failure')),
  activation_id text REFERENCES quasit_activation,
  snapshot_id text NOT NULL,
  settings_id text NOT NULL REFERENCES quasit_settings_version,
  validation_id text NOT NULL REFERENCES quasit_validation,
  root_task_id text NOT NULL,
  case_id text,
  workflow_id text REFERENCES quasit_workflow_guard,
  actor text,
  selectors bytea NOT NULL CHECK (octet_length(selectors) <= ${String(maxSelectorsBytes)}),
  admitted_at double precision NOT NULL,
  deletion_planned_at double precision,
  ended_seen_at double precision,
  CONSTRAINT quasit_run_admission_is_test
    CHECK (activation_id IS NOT NULL OR (origin = 'request' AND workflow_id IS NULL)),
  CONSTRAINT quasit_run_admission_has_case CHECK (case_id IS NULL OR activation_id IS NULL),
  CONSTRAINT quasit_run_admission_has_workflow CHECK (CASE origin
    WHEN 'trigger' THEN workflow_id IS NOT NULL WHEN 'failure' THEN workflow_id IS NULL ELSE true END),
  CONSTRAINT quasit_run_admission_has_actor CHECK (actor <> '' AND (actor IS NULL OR origin = 'request')),
  FOREIGN KEY (snapshot_id, root_task_id) REFERENCES quasit_snapshot_task,
  FOREIGN KEY (snapshot_id, case_id) REFERENCES quasit_snapshot_case
);
CREATE INDEX IF NOT EXISTS quasit_run_admission_case
  ON quasit_run_admission (case_id, admitted_at, run_id COLLATE "C") WHERE case_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS quasit_run_admission_activation ON quasit_run_admission (activation_id);
CREATE INDEX IF NOT EXISTS quasit_run_admission_root ON quasit_run_admission (snapshot_id, root_task_id);
CREATE INDEX IF NOT EXISTS quasit_run_admission_settings ON quasit_run_admission (settings_id);
CREATE INDEX IF NOT EXISTS quasit_run_admission_validation ON quasit_run_admission (validation_id);
CREATE INDEX IF NOT EXISTS quasit_run_admission_workflow ON quasit_run_admission (workflow_id);
CREATE INDEX IF NOT EXISTS quasit_run_admission_end_unseen ON quasit_run_admission (run_id) WHERE ended_seen_at IS NULL;
CREATE INDEX IF NOT EXISTS quasit_run_admission_deletion ON quasit_run_admission (run_id)
  WHERE deletion_planned_at IS NOT NULL;
`;

/** One simple query, so Postgres applies it in one implicit transaction if the caller has none. */
export async function applyAdmissionSchema(db: Queryable) {
  await db.query(schema);
}
