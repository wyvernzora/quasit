import type { PreparedSave } from "../../../saved/save/prepare.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

import { batchesOf } from "./batches.js";

const insertTasks = `INSERT INTO quasit_snapshot_task (snapshot_id, task_id, version_id, name)
SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[])`;

const insertCases = `INSERT INTO quasit_snapshot_case (snapshot_id, task_id, case_id, version_id)
SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[])`;

/** `($1, $2), ($3, $4)` for two rows of two columns, so that bytes are sent as they are and not as text. */
function placeholders(rows: number, columns: number) {
  const row = (at: number) =>
    `(${Array.from({ length: columns }, (_, column) => `$${String(at * columns + column + 1)}`).join(", ")})`;
  return Array.from({ length: rows }, (_, at) => row(at)).join(", ");
}

interface Made {
  readonly authored: Uint8Array;
}

export interface Statement {
  readonly sql: string;
  readonly values: unknown[];
}

/** Several statements where the versions are large, each of which has to end within its limit. */
const versionInserts = <Version extends Made>(
  into: string,
  versions: readonly Version[],
  valuesOf: (version: Version) => readonly unknown[],
): Statement[] =>
  batchesOf(versions, ({ authored }) => authored.byteLength).map(batch => {
    const rows = batch.map(valuesOf);
    return {
      sql: `INSERT INTO ${into} VALUES ${placeholders(rows.length, rows[0]?.length ?? 0)}`,
      values: rows.flat(),
    };
  });

/** The snapshot, then its tasks, then its cases, each of which refers to one of those before. */
function snapshotInserts({ draftId, members, membershipDigest }: PreparedSave): Statement[] {
  const { tasks, cases } = members;
  return [
    {
      sql: "INSERT INTO quasit_snapshot (id, membership_digest) VALUES ($1, $2)",
      values: [draftId, membershipDigest],
    },
    {
      sql: insertTasks,
      values: [draftId, tasks.map(({ id }) => id), tasks.map(({ version }) => version), tasks.map(({ name }) => name)],
    },
    {
      sql: insertCases,
      values: [
        draftId,
        cases.map(({ taskId }) => taskId),
        cases.map(({ id }) => id),
        cases.map(({ version }) => version),
      ],
    },
  ];
}

/** What stores the new versions of a prepared draft and the snapshot with all its members, in this order. */
export const draftInserts = (prepared: PreparedSave): readonly Statement[] => [
  ...versionInserts(
    "quasit_task_version (id, task_id, name, driver, authored, authored_digest)",
    prepared.newTasks,
    ({ member, driver, authored }) => [member.version, member.id, member.name, driver, authored, member.digest],
  ),
  ...versionInserts(
    "quasit_case_version (id, case_id, task_id, authored, digest)",
    prepared.newCases,
    ({ member, authored }) => [member.version, member.id, member.taskId, authored, member.digest],
  ),
  ...snapshotInserts(prepared),
];

/** Store a whole draft, to which nothing is added later. */
export async function insertDraft(session: Queryable, inserts: readonly Statement[]) {
  for (const { sql, values } of inserts) {
    await guarded(session.query(sql, values));
  }
}
