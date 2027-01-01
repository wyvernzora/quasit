import type { TestedMembers } from "../../../saved/check/queue.js";
import { CheckRefusal } from "../../../saved/check/read/refusal.js";
import type { SubjectTask } from "../../../saved/check/subject.js";
import type { Digest, VersionId } from "../../../saved/identity/ids.js";
import { preparationAbis } from "../../../saved/prepare/product.js";
import { decodeCaseHead } from "../../../saved/save/authored.js";
import type { SavedCase } from "../../../saved/save/membership.js";
import { guarded, validText } from "../../failure.js";
import type { Queryable } from "../../queryable.js";
import { readContents, type SizedVersion } from "../draft/contents.js";

const readTested = `SELECT root.task_id IS NOT NULL AS "hasRoot", one.case_id AS "caseId", one.version_id AS version,
  saved.digest
FROM quasit_snapshot AS snapshot
LEFT JOIN quasit_snapshot_task AS root ON root.snapshot_id = snapshot.id AND root.task_id = $2
LEFT JOIN quasit_snapshot_case AS one
  ON one.snapshot_id = snapshot.id AND one.task_id = root.task_id AND one.case_id = $3
LEFT JOIN quasit_case_version AS saved ON saved.id = one.version_id
WHERE snapshot.id = $1`;

interface TestedRow {
  readonly hasRoot: boolean;
  readonly caseId: string | null;
  readonly version: VersionId;
  readonly digest: Digest;
}

/**
 * Whether the snapshot has the root, and the case as one of the root where a case is tested, with the case as the
 * snapshot has it. Nothing if there is no such snapshot.
 */
export async function testedRows(
  db: Queryable,
  snapshotId: string,
  { root, caseId }: Pick<TestedMembers, "root" | "caseId">,
) {
  validText(snapshotId, root, caseId ?? "");
  const { rows } = await guarded(db.query(readTested, [snapshotId, root, caseId]));
  const [row] = rows as TestedRow[];
  if (!row) {
    return undefined;
  }
  const { hasRoot, caseId: id, version, digest } = row;
  return {
    isInside: hasRoot && (caseId === undefined || id !== null),
    case: id === null ? null : { id, taskId: root, version, digest },
  };
}

/**
 * The members of a snapshot as its rows have them, in the order of their IDs. What a task calls and the name of a case
 * are in their content.
 */
export interface MemberRows {
  readonly membershipDigest: Digest;
  readonly tasks: readonly Omit<SubjectTask, "calls">[];
  readonly cases: readonly (Omit<SavedCase, "name"> & SizedVersion)[];
}

const readDigest = `SELECT membership_digest AS "membershipDigest" FROM quasit_snapshot WHERE id = $1`;

/** The ABI is empty for a driver that this server has none for, and so has no product of either. */
const readTasks = `SELECT member.task_id AS id, member.name, member.version_id AS version,
  saved.authored_digest AS digest, saved.driver, coalesce($2::jsonb ->> saved.driver, '') AS abi,
  outcome.product_digest AS product
FROM quasit_snapshot_task AS member
JOIN quasit_task_version AS saved ON saved.id = member.version_id
LEFT JOIN quasit_task_outcome AS outcome ON outcome.version_id = saved.id
  AND outcome.abi = $2::jsonb ->> saved.driver AND outcome.authored_digest = saved.authored_digest
WHERE member.snapshot_id = $1 ORDER BY member.task_id COLLATE "C"`;

const readCases = `SELECT member.case_id AS id, member.task_id AS "taskId", member.version_id AS version,
  saved.digest, octet_length(saved.authored) AS bytes
FROM quasit_snapshot_case AS member JOIN quasit_case_version AS saved ON saved.id = member.version_id
WHERE member.snapshot_id = $1 ORDER BY member.case_id COLLATE "C"`;

/** Reads no content and no product, so it fits in a decision. Nothing if there is no such snapshot. */
export async function memberRows(db: Queryable, snapshotId: string): Promise<MemberRows | undefined> {
  const [snapshot] = (await guarded(db.query(readDigest, [snapshotId]))).rows as Pick<MemberRows, "membershipDigest">[];
  if (!snapshot) {
    return undefined;
  }
  const tasks = await guarded(db.query(readTasks, [snapshotId, JSON.stringify(preparationAbis)]));
  const cases = await guarded(db.query(readCases, [snapshotId]));
  return { ...snapshot, tasks: tasks.rows as MemberRows["tasks"], cases: cases.rows as MemberRows["cases"] };
}

function nameIn(authored: Uint8Array) {
  try {
    return decodeCaseHead(authored).name;
  } catch {
    throw new CheckRefusal("damaged_record");
  }
}

/** The cases with their names. It reads their content, which has no place in a decision. */
export async function namedCases(db: Queryable, cases: MemberRows["cases"]): Promise<readonly SavedCase[]> {
  const names = new Map<VersionId, string>();
  for await (const { version, authored } of readContents(db, "quasit_case_version", cases)) {
    names.set(version, nameIn(authored));
  }
  return cases.map(({ id, taskId, version, digest }) => ({
    ...{ id, taskId, version, digest },
    name: names.get(version) ?? "",
  }));
}
