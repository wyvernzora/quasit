import { setImmediate as nextTurn } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import type { Queryable } from "../../../store/queryable.js";
import { outcomeBytes, outcomeSizes, versionSizes } from "../../../store/saved/check/records.js";
import { readContents, type SizedVersion } from "../../../store/saved/draft/contents.js";
import type { ObjectId, VersionId } from "../../identity/ids.js";
import { fitsRecord } from "../../prepare/limits.js";
import { CheckGrant } from "../grant.js";
import type { CaseRecord, TaskRecord } from "../job.js";
import { requiredCases, requiredTasks, type Scoped } from "../scope.js";
import type { CheckSubject, SubjectTask } from "../subject.js";

import { type SelectionLimits, selectionLimits } from "./limits.js";
import { linksIn, type TaskLinks } from "./links.js";
import { CheckRefusal } from "./refusal.js";

const totalOf = (...lists: (readonly { readonly bytes: number }[])[]) =>
  lists.flat().reduce((sum, { bytes }) => sum + bytes, 0);

function refuseTooMany({ tasks, cases }: Pick<CheckSubject, "tasks" | "cases">, members: number) {
  if (tasks.length + cases.length > members) {
    throw new CheckRefusal("selection_too_large");
  }
}

/**
 * What each granted task calls, for `withCalls`, by the links that are stored with its version. Null for one that cannot
 * be read or is too large to be prepared. It reads and decodes the versions, so call it before a decision and outside
 * its lock. A version never changes, so what it answers stays true. Rejects with a `CheckRefusal`, before it reads any,
 * if the members are too many or the versions are too large together.
 */
export async function storedCalls(
  db: Queryable,
  grant: CheckGrant,
  limits: Partial<Pick<SelectionLimits, "members" | "recordBytes">> = {},
) {
  const { members, recordBytes } = { ...selectionLimits, ...limits };
  const subject = CheckGrant.subjectOf(grant);
  refuseTooMany(subject, members);
  const { tasks } = subject;
  const byVersion = new Map(tasks.map(task => [task.version, task]));
  const calls = new Map<ObjectId, SubjectTask["calls"]>(tasks.map(({ id }) => [id, null]));
  const sizes = await versionSizes(db, "quasit_task_version", [...byVersion.keys()]);
  const readable = sizes.filter(({ bytes }) => fitsRecord(bytes));
  if (totalOf(readable) > recordBytes) {
    throw new CheckRefusal("selection_too_large");
  }
  for await (const { version, authored } of readContents(db, "quasit_task_version", readable)) {
    const member = byVersion.get(version);
    if (member) {
      calls.set(member.id, linksIn(authored, member)?.calls ?? null);
    }
    // Each can take a while to decode, and the server has other work.
    await nextTurn();
  }
  return calls;
}

async function sizesOf(db: Queryable, tasks: readonly SubjectTask[], cases: CheckSubject["cases"]) {
  const versions = tasks.map(({ version }) => version);
  const caseVersions = cases.map(({ version }) => version);
  // One after the other, so that none goes on once another has failed and the caller has gone.
  const authored = await versionSizes(db, "quasit_task_version", versions);
  const outcomes = await outcomeSizes(db, tasks);
  const written = await versionSizes(db, "quasit_case_version", caseVersions);
  if (authored.length < versions.length || written.length < cases.length) {
    throw new CheckRefusal("damaged_record");
  }
  return { authored, outcomes, written };
}

async function contentsOf(db: Queryable, table: Parameters<typeof readContents>[1], sizes: readonly SizedVersion[]) {
  const contents = new Map<VersionId, Uint8Array>();
  for await (const { version, authored } of readContents(db, table, sizes)) {
    contents.set(version, authored);
  }
  return contents;
}

async function resultsOf(db: Queryable, sizes: Parameters<typeof outcomeBytes>[1]) {
  const results = new Map<VersionId, Pick<TaskRecord, "product" | "diagnostic">>();
  for await (const { version, product, diagnostic } of outcomeBytes(db, sizes)) {
    results.set(version, { product, diagnostic });
  }
  return results;
}

/**
 * The outcomes that the subject was made with. One that was not prepared then is taken as such, whatever there is of it
 * now, since the report is of the subject.
 */
function selectedOutcomes(tasks: readonly SubjectTask[], sizes: Awaited<ReturnType<typeof outcomeSizes>>) {
  const byVersion = new Map(sizes.map(size => [size.version, size]));
  return tasks.flatMap(({ version, product }) => {
    const size = byVersion.get(version);
    if (product !== null && size?.product !== product) {
      throw new CheckRefusal("damaged_record");
    }
    return size?.product === product ? [size] : [];
  });
}

async function linksOf({ calls, ...member }: SubjectTask, authored: Uint8Array): Promise<TaskLinks | undefined> {
  // Each can take a while to decode, and the server has other work.
  await nextTurn();
  const links = linksIn(authored, member);
  if (links && calls && !isDeepStrictEqual(links.calls, calls)) {
    throw new CheckRefusal("damaged_record");
  }
  return links;
}

export interface SelectedRecords {
  readonly tasks: readonly TaskRecord[];
  readonly cases: readonly CaseRecord[];
  /** Of the tasks that can be read. */
  readonly links: readonly TaskLinks[];
}

/**
 * Read all that a check of the subject goes by, and no more. The lengths come first, and nothing is read of a selection
 * that is too large. A product is not decoded here, since bytes that are none can take long to refuse.
 */
export async function selectedRecords(
  db: Queryable,
  subject: Scoped,
  { members, recordBytes }: Pick<SelectionLimits, "members" | "recordBytes">,
): Promise<SelectedRecords> {
  refuseTooMany(subject, members);
  const taskIds = new Set(requiredTasks(subject));
  const caseIds = new Set(requiredCases(subject));
  const tasks = subject.tasks.filter(({ id }) => taskIds.has(id));
  const cases = subject.cases.filter(({ id }) => caseIds.has(id));
  const sizes = await sizesOf(db, tasks, cases);
  const outcomes = selectedOutcomes(tasks, sizes.outcomes);
  if (totalOf(sizes.authored, outcomes, sizes.written) > recordBytes) {
    throw new CheckRefusal("selection_too_large");
  }
  const authored = await contentsOf(db, "quasit_task_version", sizes.authored);
  const written = await contentsOf(db, "quasit_case_version", sizes.written);
  const results = await resultsOf(db, outcomes);
  const links: TaskLinks[] = [];
  for (const task of tasks) {
    const found = await linksOf(task, authored.get(task.version) ?? new Uint8Array());
    links.push(...(found ? [found] : []));
  }
  return {
    tasks: tasks.map(({ id, version }) => ({
      id,
      authored: authored.get(version) ?? new Uint8Array(),
      product: null,
      diagnostic: null,
      ...results.get(version),
    })),
    cases: cases.map(({ id, version }) => ({ id, authored: written.get(version) ?? new Uint8Array() })),
    links,
  };
}
