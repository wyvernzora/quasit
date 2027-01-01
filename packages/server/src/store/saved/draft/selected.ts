import type { TaskText } from "../../../saved/commands/request.js";
import type { ObjectId, VersionId } from "../../../saved/identity/ids.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

import type { SizedVersion } from "./contents.js";

export type MemberKind = "case" | "task";

interface SelectedVersion extends SizedVersion {
  readonly id: string;
}

const versionsSql = (kind: MemberKind) => `SELECT member.${kind}_id AS id, saved.id AS version,
  octet_length(saved.authored) AS bytes
FROM quasit_snapshot_${kind} AS member JOIN quasit_${kind}_version AS saved ON saved.id = member.version_id
WHERE member.snapshot_id = $1 AND member.${kind}_id = ANY($2::text[])`;

/** Those of the members that the snapshot has, in no order. */
export const selectedVersions = async (db: Queryable, snapshotId: string, kind: MemberKind, ids: readonly string[]) =>
  (await guarded(db.query(versionsSql(kind), [snapshotId, ids]))).rows as SelectedVersion[];

const readTaken = "SELECT name FROM quasit_snapshot_task WHERE snapshot_id = $1 AND name = ANY($2::text[])";

/** Those of the names that a task of the snapshot has. */
export async function takenNames(db: Queryable, snapshotId: string, names: readonly string[]) {
  const { rows } = await guarded(db.query(readTaken, [snapshotId, names]));
  return new Set((rows as { readonly name: string }[]).map(({ name }) => name));
}

/** Whether the snapshot is there. Nothing is ever taken out of one that is. */
export async function hasSnapshot(db: Queryable, snapshotId: string) {
  return (await guarded(db.query("SELECT FROM quasit_snapshot WHERE id = $1", [snapshotId]))).rows.length > 0;
}

/** The ID of a case is no `ObjectId`, and the name of one is in its content. */
export type ListedMember =
  | { readonly kind: "case"; readonly id: string; readonly version: VersionId }
  | {
      readonly kind: "task";
      readonly id: ObjectId;
      readonly version: VersionId;
      readonly name: string;
      readonly driver: TaskText["driver"];
    };

/** In the order of the primary keys, which finds a page without the rest of the set. */
const readPage = `SELECT * FROM (
  (SELECT 'case' AS kind, case_id AS id, version_id AS version, NULL AS name, NULL AS driver
  FROM quasit_snapshot_case WHERE snapshot_id = $1 AND case_id > $2 ORDER BY case_id LIMIT $4)
  UNION ALL SELECT 'task', member.task_id, member.version_id, member.name, saved.driver
  FROM (
    SELECT * FROM quasit_snapshot_task WHERE snapshot_id = $1 AND task_id > $3 ORDER BY task_id LIMIT $4
  ) AS member JOIN quasit_task_version AS saved ON saved.id = member.version_id
) AS member ORDER BY kind, id LIMIT $4`;

export interface MemberPlace {
  readonly kind: MemberKind;
  readonly id: string;
}

/** After which ID the cases go on, and the tasks. No ID is empty, and after a task there is no case, as null has it. */
const placesAfter = (after: MemberPlace | undefined) =>
  after?.kind === "task" ? [null, after.id] : [after?.id ?? "", ""];

/** The next members of the snapshot, the cases before the tasks, each in the one order that the database gives IDs. */
export const memberPage = async (
  db: Queryable,
  snapshotId: string,
  after: MemberPlace | undefined,
  limit: number,
): Promise<readonly ListedMember[]> =>
  (await guarded(db.query(readPage, [snapshotId, ...placesAfter(after), limit]))).rows as ListedMember[];

/** The name and the owner of a case are within it: of 120 and 200 characters, each of at most four bytes. */
const readCaseHeads = `SELECT id AS version, substring(authored FROM 1 FOR 2048) AS head FROM quasit_case_version
WHERE id = ANY($1::text[])`;

/** The beginning of each version, for `decodeCaseHead`. */
export async function caseHeads(db: Queryable, versions: readonly VersionId[]): Promise<Map<VersionId, Uint8Array>> {
  const { rows } = await guarded(db.query(readCaseHeads, [versions]));
  return new Map((rows as { version: VersionId; head: Uint8Array }[]).map(({ version, head }) => [version, head]));
}
