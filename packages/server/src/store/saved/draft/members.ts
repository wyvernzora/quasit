import { memberKey } from "../../../saved/commands/parse.js";
import type { Original } from "../../../saved/commands/request.js";
import type { VersionId } from "../../../saved/identity/ids.js";
import { decodeCaseHead } from "../../../saved/save/authored.js";
import { membershipDigest, type SavedCase, type SavedMembers, type SavedTask } from "../../../saved/save/membership.js";
import type { Heads, Observed } from "../../../saved/save/observed.js";
import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

import { MissingRecords, readContents, type SizedVersion } from "./contents.js";

const readSnapshot = "SELECT membership_digest AS digest FROM quasit_snapshot WHERE id = $1";

const readTasks = `SELECT member.task_id AS id, member.name, member.version_id AS version,
  saved.authored_digest AS digest, octet_length(saved.authored) AS bytes
FROM quasit_snapshot_task AS member JOIN quasit_task_version AS saved
  ON saved.id = member.version_id AND saved.task_id = member.task_id AND saved.name = member.name
WHERE member.snapshot_id = $1`;

const readCases = `SELECT member.case_id AS id, member.task_id AS "taskId", member.version_id AS version,
  saved.digest, octet_length(saved.authored) AS bytes
FROM quasit_snapshot_case AS member JOIN quasit_case_version AS saved
  ON saved.id = member.version_id AND saved.case_id = member.case_id AND saved.task_id = member.task_id
WHERE member.snapshot_id = $1`;

/** The name of a case is only in its content. */
type UnnamedCase = Omit<SavedCase, "name"> & SizedVersion;

interface StoredSet {
  readonly digest: string;
  readonly tasks: readonly (SavedTask & SizedVersion)[];
  readonly cases: readonly UnnamedCase[];
}

/** The two sets that the heads select, and what of their content a command needs. */
export interface StoredMembers extends Pick<Observed, "draft" | "live" | "authored"> {
  /** Every task version of the two sets. */
  readonly taskSizes: ReadonlyMap<VersionId, SizedVersion>;
}

async function readSet(db: Queryable, snapshotId: string): Promise<StoredSet> {
  const [snapshot] = (await guarded(db.query(readSnapshot, [snapshotId]))).rows as { digest: string }[];
  if (!snapshot) {
    throw new MissingRecords();
  }
  const tasks = await guarded(db.query(readTasks, [snapshotId]));
  const cases = await guarded(db.query(readCases, [snapshotId]));
  return { ...snapshot, tasks: tasks.rows as StoredSet["tasks"], cases: cases.rows as UnnamedCase[] };
}

async function liveSnapshot(db: Queryable, activationId: string) {
  const sql = "SELECT snapshot_id AS id FROM quasit_activation WHERE id = $1";
  const [live] = (await guarded(db.query(sql, [activationId]))).rows as { id: string }[];
  if (!live) {
    throw new MissingRecords();
  }
  return live.id;
}

const bySize = (versions: readonly SizedVersion[]) =>
  new Map(versions.map(({ version, bytes }) => [version, { version, bytes }]));

/** The set under the digest it was stored with, which covers every member and so shows one that is gone. */
function wholeSet({ digest, tasks, cases }: StoredSet, names: ReadonlyMap<VersionId, string>): SavedMembers {
  const members = {
    tasks: tasks.map(task => ({ id: task.id, name: task.name, version: task.version, digest: task.digest })),
    cases: cases.map(({ id, taskId, version, ...one }) => {
      const name = names.get(version);
      if (name === undefined) {
        throw new MissingRecords();
      }
      return { id, taskId, name, version, digest: one.digest };
    }),
  };
  if (membershipDigest(members) !== digest) {
    throw new MissingRecords();
  }
  return members;
}

/** Of the versions that `originals` lists, those that the draft has. A client's ID alone selects nothing. */
function listedVersions({ tasks, cases }: StoredSet, originals: readonly Original[]) {
  const listed = new Map(originals.map(one => [memberKey(one), one.versionId]));
  const isListed = (key: Parameters<typeof memberKey>[0], version: VersionId) => listed.get(memberKey(key)) === version;
  return {
    tasks: tasks.filter(({ id, version }) => isListed({ taskId: id }, version)),
    cases: new Set(cases.filter(({ id, version }) => isListed({ caseId: id }, version)).map(({ version }) => version)),
  };
}

/** The names of all cases, and the bytes of those in `kept`. */
async function readCaseContents(db: Queryable, cases: readonly UnnamedCase[], kept: ReadonlySet<VersionId>) {
  const owners = new Map(cases.map(({ version, taskId }) => [version, taskId]));
  const names = new Map<VersionId, string>();
  const authored = new Map<VersionId, Uint8Array>();
  for await (const stored of readContents(db, "quasit_case_version", [...bySize(cases).values()])) {
    const { name, taskId } = decodeCaseHead(stored.authored);
    if (taskId !== owners.get(stored.version)) {
      throw new MissingRecords();
    }
    names.set(stored.version, name);
    if (kept.has(stored.version)) {
      authored.set(stored.version, stored.authored);
    }
  }
  return { names, authored };
}

/**
 * The members of the draft and of Live, with the content of the versions in `originals`. What a head selects never
 * changes, so this needs no lock and all of it is of these heads. Once another draft is selected it can be removed:
 * this then rejects with `MissingRecords`, as it does for a set that is damaged.
 */
export async function readMembers(
  db: Queryable,
  { draftId, liveId }: Pick<Heads, "draftId" | "liveId">,
  originals: readonly Original[],
): Promise<StoredMembers> {
  const liveSnapshotId = await liveSnapshot(db, liveId);
  const draft = await readSet(db, draftId);
  const live = liveSnapshotId === draftId ? draft : await readSet(db, liveSnapshotId);
  const listed = listedVersions(draft, originals);
  const { names, authored } = await readCaseContents(db, [...draft.cases, ...live.cases], listed.cases);
  for await (const stored of readContents(db, "quasit_task_version", listed.tasks)) {
    authored.set(stored.version, stored.authored);
  }
  return {
    draft: wholeSet(draft, names),
    live: wholeSet(live, names),
    authored,
    taskSizes: bySize([...draft.tasks, ...live.tasks]),
  };
}
