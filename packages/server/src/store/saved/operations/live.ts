import { maxSettingsBytes } from "../../../saved/activate/settings/form.js";
import type { Digest } from "../../../saved/identity/ids.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";
import { MissingRecords } from "../draft/contents.js";

/** What an activation selects, which never changes. */
export interface ActivatedPair {
  readonly activationId: string;
  readonly snapshotId: string;
  readonly settingsId: string;
}

export interface SettingsRow {
  readonly id: string;
  readonly digest: Digest;
  readonly bytes: Uint8Array;
}

const readPair = `SELECT id AS "activationId", snapshot_id AS "snapshotId", settings_id AS "settingsId"
FROM quasit_activation WHERE id = $1`;

async function onlyRow<Row>(db: Queryable, sql: string, id: string) {
  const [row] = (await guarded(db.query(sql, [id]))).rows as Row[];
  if (!row) {
    throw new MissingRecords();
  }
  return row;
}

export const activatedPair = (db: Queryable, activationId: string) =>
  onlyRow<ActivatedPair>(db, readPair, activationId);

const readSettings = `SELECT id, digest, policy AS bytes FROM quasit_settings_version
WHERE id = $1 AND octet_length(policy) <= ${String(maxSettingsBytes)}`;

/** One version of the settings, none for a longer one. It never changes, so read it before a decision. */
export const settingsRow = (db: Queryable, settingsId: string) => onlyRow<SettingsRow>(db, readSettings, settingsId);

const readNames =
  "SELECT task_id AS id, name FROM quasit_snapshot_task WHERE snapshot_id = $1 AND task_id = ANY($2::text[])";

/** What those of the tasks that the snapshot has are called in it, by their IDs. */
export async function taskNames(db: Queryable, snapshotId: string, ids: readonly string[]) {
  const { rows } = await guarded(db.query(readNames, [snapshotId, ids]));
  return new Map((rows as { readonly id: string; readonly name: string }[]).map(({ id, name }) => [id, name]));
}

const readHeld = 'SELECT name FROM quasit_secrets ORDER BY name COLLATE "C"';

/** The names of the secrets that there are. No value is read. */
export const heldSecrets = async (db: Queryable): Promise<readonly string[]> =>
  ((await guarded(db.query(readHeld))).rows as { readonly name: string }[]).map(({ name }) => name);

const readSecretChanges = "SELECT coalesce(sum(generation), 0)::text AS changes FROM quasit_secret_generation";

/** How often any secret was set, replaced or deleted, as Postgres writes it. No row goes, so it only ever goes up. */
export async function secretChanges(db: Queryable) {
  const { rows } = await guarded(db.query(readSecretChanges));
  return (rows as { readonly changes: string }[])[0]?.changes ?? "";
}

const readNow = "SELECT extract(epoch FROM clock_timestamp())::float8 * 1000 AS now";

/** What the database's clock says, in epoch milliseconds. */
export async function databaseNow(db: Queryable) {
  const { rows } = await guarded(db.query(readNow));
  return (rows as { readonly now: number }[])[0]?.now ?? NaN;
}

const readAction = `SELECT action_generation AS action FROM quasit_workflow_guard
WHERE workflow_id = $1 AND NOT retired`;

/**
 * How often what the workflow does has changed, as Postgres writes it, or nothing if it is not there any more. It locks
 * nothing, so only a decision is sure that it still is so.
 */
export async function actionGeneration(db: Queryable, workflowId: string) {
  const { rows } = await guarded(db.query(readAction, [workflowId]));
  return (rows as { readonly action: string }[])[0]?.action;
}

const readRetired = `SELECT
  ARRAY(SELECT workflow_id FROM quasit_workflow_guard WHERE retired AND workflow_id = ANY($1::text[])) AS workflows,
  ARRAY(SELECT subject_id FROM quasit_authority WHERE kind = 'connection' AND subject_id = ANY($1::text[])) AS connections`;

/** Those of the IDs that a removed workflow had, and those that a connection has or had. */
export async function knownIds(db: Queryable, ids: readonly string[]) {
  const { rows } = await guarded(db.query(readRetired, [ids]));
  const [{ workflows, connections }] = rows as [Record<"workflows" | "connections", readonly string[]>];
  return { workflows: new Set(workflows), connections: new Set(connections) };
}
