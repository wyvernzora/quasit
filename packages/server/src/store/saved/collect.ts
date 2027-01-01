import { codes, QuasitError } from "@quasit/core";

import { nowMs } from "../database-clock.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { removeExpiredReviews } from "./reviews/store.js";
import { removeExpiredAttempts } from "./validation/attempts.js";
import { removeExpiredPins } from "./validation/pins.js";

/** How many rows of each kind were deleted. */
export interface Collected {
  readonly snapshots: number;
  readonly taskMembers: number;
  readonly caseMembers: number;
  readonly taskVersions: number;
  readonly caseVersions: number;
}

/** How long evidence that has expired is kept, and the receipt of a command whose window has closed. */
export const keptMs = 24 * 60 * 60_000;

const memberTables = ["quasit_snapshot_task", "quasit_snapshot_case"];
/** What goes with the last of its references, in the order in which a collection of snapshots locks them. */
const collectedTables = ["quasit_snapshot", ...memberTables, "quasit_task_version", "quasit_case_version"];

type SharedTable = "quasit_task_version" | "quasit_case_version" | "quasit_validation";

/**
 * Delete up to `limit` pieces of evidence that expired a day ago and that no row references, after the expired reviews,
 * which could be all that does. Answers how many. What is said of `collectSnapshots` below on the session, the locks,
 * the foreign keys and fewer than `limit` holds here too.
 */
export async function collectEvidence(session: Queryable, limit: number): Promise<number> {
  await beginCollection(session, limit, ["quasit_validation"]);
  await removeExpiredReviews(session);
  const unreferenced = await unreferencedCondition(session, ["quasit_validation"]);
  // Not at once: whoever read its review or named its ID while it was good may look for it a moment later.
  // The clock is read in a query of its own, since Postgres looks up no index by a function that is volatile.
  const expired = await selectedIds(
    session,
    `SELECT id FROM quasit_validation AS saved
     WHERE expires_at <= (SELECT ${nowMs} - ${String(keptMs)}) AND ${unreferenced}
     ORDER BY expires_at LIMIT $1::bigint`,
    limit,
  );
  return deleteUnreferenced(session, "quasit_validation", expired);
}

/**
 * Delete up to `limit` snapshots that nothing references, with their members and those versions of the members that
 * nothing else references. A row of any table with a foreign key to a snapshot or to one of its members keeps the whole
 * snapshot, unless the key cascades its delete: such a row goes with what it references, as what came of preparing a
 * version does. Age never counts, but pins, attempts at a check and reviews that have expired are removed first. Only
 * versions of the snapshots deleted here are looked at. One that something else references then stays, and stays for
 * good if no snapshot that is deleted later has it.
 *
 * `session` is one connection inside a read committed transaction of the caller, which holds the row of the head. If
 * this rejects, the caller rolls back and may try again in a new transaction. A snapshot that is referenced while this
 * waits for it is left out, so fewer than `limit`, or none, does not prove that no other is left.
 *
 * This locks the row of the head, then the tables, and only then reads the foreign keys. The head is first, as for
 * every writer, so that nobody who holds it waits for this. From the lock of the tables on, no foreign key to a table
 * of snapshots, members or versions can be added, so the keys that are read then are all there are until this ends.
 */
export async function collectSnapshots(session: Queryable, limit: number): Promise<Collected> {
  await beginCollection(session, limit, collectedTables);
  // After the tables, since whoever applies the schema locks these first and the table of pins later.
  await removeExpiredPins(session);
  await removeExpiredAttempts(session);
  await removeExpiredReviews(session);
  const snapshotIds = await lockUnreferencedSnapshots(session, limit);
  const taskVersionIds = await memberVersions(session, "quasit_snapshot_task", snapshotIds);
  const caseVersionIds = await memberVersions(session, "quasit_snapshot_case", snapshotIds);
  const deleteOf = (table: string, column: string) =>
    deletedRows(session, `DELETE FROM ${table} WHERE ${column} = ANY($1::text[])`, snapshotIds);
  const caseMembers = await deleteOf("quasit_snapshot_case", "snapshot_id");
  const taskMembers = await deleteOf("quasit_snapshot_task", "snapshot_id");
  const snapshots = await deleteOf("quasit_snapshot", "id");
  const caseVersions = await deleteUnreferenced(session, "quasit_case_version", caseVersionIds);
  const taskVersions = await deleteUnreferenced(session, "quasit_task_version", taskVersionIds);
  return { snapshots, taskMembers, caseMembers, taskVersions, caseVersions };
}

async function beginCollection(session: Queryable, limit: number, tables: readonly string[]) {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new QuasitError(codes.invalid, "The limit of a collection must be a positive integer");
  }
  await refuseOldView(session);
  await lockHead(session);
  // The mode of a `DELETE`, which keeps foreign keys to these tables from being added and holds up neither saves nor pins.
  await guarded(session.query(`LOCK TABLE ${tables.join(", ")} IN ROW EXCLUSIVE MODE`));
}

/** At a stricter level the second look at the references would not see one that was committed since the first. */
async function refuseOldView(session: Queryable) {
  const { rows } = await guarded(session.query("SELECT current_setting('transaction_isolation') AS isolation"));
  if ((rows[0] as { isolation: string }).isolation !== "read committed") {
    throw new QuasitError(codes.invalid, "Snapshots are collected in a read committed transaction only");
  }
}

/** Changes nothing for a caller that holds the row already. Without a head nothing tells which snapshot is the draft. */
async function lockHead(session: Queryable) {
  const { rowCount } = await guarded(session.query("SELECT FROM quasit_workspace FOR UPDATE"));
  if (rowCount !== 1) {
    throw new QuasitError(codes.invalid, "Snapshots are not collected from an installation without a head");
  }
}

async function lockUnreferencedSnapshots(session: Queryable, limit: number) {
  const unreferenced = await unreferencedCondition(session, ["quasit_snapshot", ...memberTables]);
  const locked = await selectedIds(
    session,
    `SELECT id FROM quasit_snapshot AS saved WHERE ${unreferenced} ORDER BY id LIMIT $1::bigint FOR UPDATE`,
    limit,
  );
  await lockMembers(session, locked);
  // The locks may have waited for a reference that the first statement was too early to see. One made after them waits
  // for this transaction, whether it is to a snapshot or to a member, and finds nothing to reference if that one went.
  return selectedIds(
    session,
    `SELECT id FROM quasit_snapshot AS saved WHERE id = ANY($1::text[]) AND ${unreferenced}`,
    locked,
  );
}

/** A reference to a member locks only its row. Tasks go first, since a new case of a snapshot locks its task. */
async function lockMembers(session: Queryable, snapshotIds: string[]) {
  const lockRows = (table: string, key: string) =>
    `SELECT FROM ${table} WHERE snapshot_id = ANY($1::text[]) ORDER BY snapshot_id, ${key} FOR UPDATE`;
  await guarded(session.query(lockRows("quasit_snapshot_task", "task_id"), [snapshotIds]));
  await guarded(session.query(lockRows("quasit_snapshot_case", "case_id"), [snapshotIds]));
}

function memberVersions(session: Queryable, table: string, snapshotIds: string[]) {
  return selectedIds(
    session,
    `SELECT DISTINCT version_id AS id FROM ${table} WHERE snapshot_id = ANY($1::text[])`,
    snapshotIds,
  );
}

async function deleteUnreferenced(session: Queryable, table: SharedTable, ids: string[]) {
  const unreferenced = `id = ANY($1::text[]) AND ${await unreferencedCondition(session, [table])}`;
  // As for snapshots, the lock may wait for a reference that only the next statement sees.
  const locked = await selectedIds(
    session,
    `SELECT id FROM ${table} AS saved WHERE ${unreferenced} ORDER BY id FOR UPDATE`,
    ids,
  );
  return deletedRows(session, `DELETE FROM ${table} AS saved WHERE ${unreferenced}`, locked);
}

/**
 * Each foreign key to one of the tables $1, by its column for the ID of the snapshot, version or evidence. One that
 * cascades its delete says itself that its rows go with what they reference, so it is left out.
 */
const readReferences = `SELECT key.conrelid::regclass::text AS "table", quote_ident(own.attname) AS "column"
FROM pg_constraint AS key
CROSS JOIN LATERAL unnest(key.conkey, key.confkey) AS pair(own, target)
JOIN pg_attribute AS own ON own.attrelid = key.conrelid AND own.attnum = pair.own
JOIN pg_attribute AS target ON target.attrelid = key.confrelid AND target.attnum = pair.target
WHERE key.contype = 'f' AND key.confrelid = ANY($1::regclass[]) AND key.confdeltype <> 'c'
  AND target.attname = CASE WHEN key.confrelid = ANY($2::regclass[]) THEN 'snapshot_id' ELSE 'id' END`;

/**
 * That no row keeps `saved` by its reference. The foreign keys are read from the database, so that a table added later
 * keeps what it references without being named here.
 */
async function unreferencedCondition(session: Queryable, tables: string[]) {
  const { rows } = await guarded(session.query(readReferences, [tables, memberTables]));
  return (rows as { table: string; column: string }[])
    .map(({ table, column }) => `NOT EXISTS (SELECT FROM ${table} AS holder WHERE holder.${column} = saved.id)`)
    .join(" AND ");
}

async function selectedIds(session: Queryable, statement: string, parameter: string[] | number) {
  const { rows } = await guarded(session.query(statement, [parameter]));
  return (rows as { id: string }[]).map(({ id }) => id);
}

async function deletedRows(session: Queryable, statement: string, ids: string[]) {
  const { rowCount } = await guarded(session.query(statement, [ids]));
  return rowCount ?? 0;
}
