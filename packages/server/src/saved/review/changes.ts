import { createHash } from "node:crypto";
import { setImmediate as nextTurn } from "node:timers/promises";

import { signedZero } from "../../durable/encode-json.js";
import { versionSizes } from "../../store/saved/check/records.js";
import { MissingRecords, readContents } from "../../store/saved/draft/contents.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { readMembers } from "../../store/saved/draft/members.js";
import { taskNames } from "../../store/saved/labels/store.js";
import { memberRows } from "../../store/saved/validation/membership.js";
import type { Queryable } from "../../store/queryable.js";
import type { Identity } from "../changes/protected.js";
import { CheckGrant } from "../check/grant.js";
import { storedCalls } from "../check/read/selection.js";
import type { SubjectTask } from "../check/subject.js";
import { unreadSubject } from "../check/run/subject.js";
import type { ObjectId, VersionId } from "../identity/ids.js";
import { decodeCase, decodeTask } from "../save/authored.js";
import type { SavedCase, SavedMembers, SavedTask } from "../save/membership.js";

import type { Reviewing } from "./reviewing.js";
import type { ReviewSelection } from "./stored.js";

interface CaseSide {
  readonly name: string;
  readonly versionId: VersionId;
  readonly taskId: ObjectId;
}

/** Null is for the side that does not have it. `fields` are those that differ, where both do. */
interface Changed<Side> {
  readonly before: Side | null;
  readonly after: Side | null;
  readonly fields: readonly string[];
}

/** Its sides are only versions, since a name is of none. */
export interface ChangedTask extends Changed<VersionId> {
  readonly taskId: ObjectId;
}

export interface ChangedCase extends Changed<CaseSide> {
  readonly caseId: string;
}

export interface ReviewedName {
  readonly taskId: string;
  readonly name: string;
  /** What it was called when the live code became live, where that is another name or set. */
  readonly earlierName?: string;
}

/** What becomes live with a candidate, in the order of the IDs. The texts are those of the versions that it names. */
export interface ReviewedChanges {
  readonly tasks: readonly ChangedTask[];
  readonly cases: readonly ChangedCase[];
  /** The tasks that stay as they are and call one that does not. */
  readonly callers: readonly ObjectId[];
  /** The cases of changed tasks that the review does not ask for. Nothing is known of how they end. */
  readonly unselected: readonly string[];
  /** What the changed tasks are called now, and the tasks that these call. */
  readonly names: readonly ReviewedName[];
}

/** The two sets that are compared, each whole, and what the tasks of the candidate call. */
export interface ComparedMembers {
  readonly candidate: SavedMembers;
  readonly live: SavedMembers;
  readonly calls: ReadonlyMap<ObjectId, SubjectTask["calls"]>;
}

/** Nothing for an actor who may not have the candidate checked, and so may not see it either. */
export async function comparedMembers(
  { reads, rules }: Pick<Reviewing, "reads" | "rules">,
  { snapshotId, liveId, contextId, actor }: Pick<ReviewSelection, "snapshotId" | "liveId" | "contextId" | "actor">,
): Promise<ComparedMembers | undefined> {
  const rows = await memberRows(reads, snapshotId);
  if (!rows) {
    throw new MissingRecords();
  }
  const execution = { attemptId: "", snapshotId, contextId, scope: { kind: "review" } } as const;
  const grant = await CheckGrant.forActor(unreadSubject(execution, rows), actor, () => rules.mayCheck(reads, actor));
  if (!grant) {
    return undefined;
  }
  const calls = await storedCalls(reads, grant);
  const { draft: candidate, live } = await readMembers(reads, { draftId: snapshotId, liveId }, []);
  return { candidate, live, calls };
}

/** What is not the same on both sides, as `protectedIdentities` compares it. */
function changedPairs<One extends SavedTask | SavedCase>(
  live: readonly One[],
  candidate: readonly One[],
  nameOf: (one: One) => string | undefined = () => undefined,
) {
  const before = new Map(live.map(member => [member.id, member]));
  const after = new Map(candidate.map(member => [member.id, member]));
  const isSame = (one?: One, other?: One) =>
    one && other && one.digest === other.digest && nameOf(one) === nameOf(other);
  return [...new Set([...before.keys(), ...after.keys()])]
    .sort()
    .map(id => ({ id, before: before.get(id), after: after.get(id) }))
    .filter(pair => !isSame(pair.before, pair.after));
}

type Pair = ReturnType<typeof changedPairs>[number];

/** The names of the fields that differ between the versions of each pair, by the ID of the member. */
async function changedFields(
  db: Queryable,
  table: Parameters<typeof readContents>[1],
  pairs: readonly Pair[],
  decode: (authored: Uint8Array) => object,
) {
  const versions = pairs.flatMap(({ before, after }) => (before && after ? [before.version, after.version] : []));
  const sizes = await versionSizes(db, table, versions);
  const digests = new Map<VersionId, ReadonlyMap<string, string>>();
  for await (const stored of readContents(db, table, sizes)) {
    // Not the version itself, since all of them together can be larger than the server.
    digests.set(stored.version, fieldDigests(decode(stored.authored)));
    // Each can take a while to decode, and the server has other work.
    await nextTurn();
  }
  return new Map(
    pairs.map(({ id, before, after }) => {
      const was = before && digests.get(before.version);
      const is = after && digests.get(after.version);
      return [id, was && is ? [...is.keys()].filter(field => was.get(field) !== is.get(field)) : []] as const;
    }),
  );
}

/** Of the text of each field, since a task can tell the order of the keys in what it is given, and the sign of a zero. */
const fieldDigests = (fields: object) =>
  new Map(
    Object.entries(fields).map(([field, value]) => [
      field,
      createHash("sha256")
        .update(JSON.stringify([value], signedZero))
        .digest("base64"),
    ]),
  );

const caseSide = (one: SavedCase | undefined): CaseSide | null =>
  one ? { name: one.name, versionId: one.version, taskId: one.taskId } : null;

/** No version has a name, so a task that somebody has just renamed would else look as if it had always been that one. */
async function reviewedNames(db: Queryable, ids: readonly string[]): Promise<ReviewedName[]> {
  const { codeSeq } = await readHeads(db);
  const names = await taskNames(db, ids);
  const earlier = await taskNames(db, ids, codeSeq);
  return Array.from(names, ([taskId, name]) => {
    const earlierName = earlier.get(taskId);
    return { taskId, name, ...(earlierName !== undefined && earlierName !== name && { earlierName }) };
  });
}

/** What the candidate would change of what is live. */
export async function reviewedChanges(
  db: Queryable,
  { candidate, live, calls }: ComparedMembers,
  selectedCases: readonly string[],
): Promise<ReviewedChanges> {
  const tasks = changedPairs(live.tasks, candidate.tasks);
  const cases = changedPairs(live.cases, candidate.cases, ({ name }) => name);
  const taskFields = await changedFields(db, "quasit_task_version", tasks, decodeTask);
  const caseFields = await changedFields(db, "quasit_case_version", cases, decodeCase);
  const changed = new Set(tasks.map(({ id }) => id));
  const selected = new Set(selectedCases);
  const called = tasks.flatMap(({ id }) => calls.get(id as ObjectId) ?? []);
  return {
    tasks: tasks.map(({ id, before, after }) => ({
      ...{ taskId: id as ObjectId, before: before?.version ?? null, after: after?.version ?? null },
      fields: taskFields.get(id) ?? [],
    })),
    cases: cases.map(({ id, before, after }) => ({
      ...{ caseId: id, before: caseSide(before), after: caseSide(after) },
      fields: caseFields.get(id) ?? [],
    })),
    callers: candidate.tasks
      .filter(({ id }) => !changed.has(id) && (calls.get(id) ?? []).some(called => changed.has(called)))
      .map(({ id }) => id)
      .sort(),
    unselected: candidate.cases
      .filter(({ id, taskId }) => changed.has(taskId) && !selected.has(id))
      .map(({ id }) => id)
      .sort(),
    names: await reviewedNames(db, [...changed, ...called]),
  };
}

const ownersIn = ({ before, after }: ChangedCase) => [before, after].flatMap(side => (side ? [side.taskId] : []));

/**
 * What a review rests on beside what it changes, for `protectedIdentities`: the tasks of the cases that it ran or
 * shows, with all the cases that these have. Of a caller only the task is shown.
 */
export function reviewReads(
  { cases, callers }: Pick<ReviewedChanges, "cases" | "callers">,
  { candidate }: Pick<ComparedMembers, "candidate">,
  ranCases: readonly string[],
): Identity[] {
  const ran = new Set(ranCases);
  const shown = new Set([
    ...cases.flatMap(ownersIn),
    ...candidate.cases.filter(({ id }) => ran.has(id)).map(({ taskId }) => taskId),
  ]);
  return [
    ...[...shown].flatMap((id): Identity[] => [
      ["task", id],
      ["case inventory", id],
    ]),
    ...callers.map((id): Identity => ["task", id]),
  ];
}
