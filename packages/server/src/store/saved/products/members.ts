import type { ObjectId, VersionId } from "../../../saved/identity/ids.js";
import type { PreparationRequest } from "../../../saved/prepare/outcome.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** A task as one snapshot has it, with what is stored of its version beside the bytes. */
export interface SelectedMember extends Omit<PreparationRequest, "abi" | "authored"> {
  readonly snapshotId: string;
}

/** A selected member, and the ABI that it is prepared for. */
export interface PreparedMember extends SelectedMember {
  readonly abi: string;
}

type Damaged<Member> = { readonly [Field in keyof Member]: Member[Field] | null };

/** A member whose version is gone has neither driver nor digest. */
export type StoredMember = Omit<SelectedMember, "driver" | "authoredDigest"> &
  Damaged<Pick<SelectedMember, "driver" | "authoredDigest">>;

/** One row at least for a snapshot that is there, so that one that is gone is not taken for one without the tasks. */
const readMembers = `SELECT snapshot.id AS "snapshotId", member.task_id AS "taskId", member.version_id AS "versionId",
  member.name, version.driver, version.authored_digest AS "authoredDigest"
FROM quasit_snapshot AS snapshot
LEFT JOIN quasit_snapshot_task AS member
  ON member.snapshot_id = snapshot.id AND ($2::text[] IS NULL OR member.task_id = ANY($2::text[]))
LEFT JOIN quasit_task_version AS version ON version.id = member.version_id
WHERE snapshot.id = $1 ORDER BY member.task_id`;

/** Those of these tasks that the snapshot has, or nothing if there is no such snapshot. */
export async function selectedMembers(
  db: Queryable,
  snapshotId: string,
  tasks: readonly ObjectId[] | "all",
): Promise<readonly StoredMember[] | undefined> {
  const { rows } = await guarded(db.query(readMembers, [snapshotId, tasks === "all" ? null : tasks]));
  const members = rows as (Omit<StoredMember, "taskId"> & { readonly taskId: ObjectId | null })[];
  return members.length === 0 ? undefined : members.filter((one): one is StoredMember => one.taskId !== null);
}

const readSize = "SELECT octet_length(authored) AS bytes FROM quasit_task_version WHERE id = $1";

/** How long the stored version is, or nothing if it is gone. */
export async function authoredSize(db: Queryable, version: VersionId) {
  const [row] = (await guarded(db.query(readSize, [version]))).rows as { readonly bytes: number }[];
  return row?.bytes;
}

const readAuthored = "SELECT authored FROM quasit_task_version WHERE id = $1";

/** Ask for the size first. */
export async function authoredBytes(db: Queryable, version: VersionId) {
  const [row] = (await guarded(db.query(readAuthored, [version]))).rows as { readonly authored: Uint8Array }[];
  return row?.authored;
}

const readReference = "SELECT FROM quasit_snapshot_task WHERE version_id = $1 LIMIT 1";

/** Whether any snapshot still has the version, which then cannot be gone. */
export const isReferenced = async (db: Queryable, version: VersionId) =>
  (await guarded(db.query(readReference, [version]))).rowCount === 1;
