import {
  type CaseVersion,
  type ReadSelection,
  readSelection,
  type SavedCase,
  type SavedTask,
  type SelectionList,
  type SelectionRead,
} from "@quasit/api/internal";

import { ApiError, via } from "../api/client.js";

import { followed } from "./followed.js";

/** The most members that one request may ask for whole. */
const mostAtOnce = 200;

/** One saved set: its tasks whole, by their IDs, and its cases by name alone, which `readCases` reads whole. */
export interface Members {
  readonly snapshotId: string;
  readonly tasks: ReadonlyMap<string, SavedTask>;
  readonly cases: readonly CaseVersion[];
}

type Selected = Pick<ReadSelection, "activationId" | "snapshotId">;
type SetName = "draft" | "live";

const nothing = { taskIds: [], caseIds: [], names: [] };

/**
 * What was read whole, by version. A version never changes and its ID is used once, whatever is restored, so it is read
 * once for as long as a set has it.
 */
const taskVersions = new Map<string, SavedTask>();
const caseVersions = new Map<string, SavedCase>();
const listedVersions = new Map<SetName, ReadonlySet<string>>();

const isTooLarge = (error: unknown) => error instanceof ApiError && error.details.reason === "selection_too_large";

/** Read members whole, in halves where they are too large for one answer. */
async function readWhole(
  selected: Selected,
  kind: "taskIds" | "caseIds",
  ids: readonly string[],
): Promise<SelectionRead[]> {
  if (ids.length === 0) {
    return [];
  }
  try {
    if (ids.length <= mostAtOnce) {
      return [await readSelection({ ...nothing, ...selected, [kind]: ids }, { via })];
    }
  } catch (error) {
    if (!isTooLarge(error) || ids.length === 1) {
      throw error;
    }
  }
  const middle = Math.ceil(ids.length / 2);
  const first = await readWhole(selected, kind, ids.slice(0, middle));
  return [...first, ...(await readWhole(selected, kind, ids.slice(middle)))];
}

async function listMembers(selected: Selected) {
  const first = await readSelection({ ...nothing, ...selected, list: {} }, { via });
  const { heads, snapshotId } = first;
  const pages: SelectionList[] = [];
  let page = first.list;
  while (page) {
    pages.push(page);
    const { next } = page;
    page = next && (await readSelection({ ...nothing, ...selected, list: { after: next } }, { via })).list;
  }
  return {
    ...{ heads, snapshotId },
    tasks: pages.flatMap(({ tasks }) => tasks),
    cases: pages.flatMap(({ cases }) => cases),
  };
}

/** Forget the versions that neither set has any more. */
function keepListed(name: SetName, versionIds: readonly string[]) {
  listedVersions.set(name, new Set(versionIds));
  const isListed = (versionId: string) => [...listedVersions.values()].some(listed => listed.has(versionId));
  for (const versions of [taskVersions, caseVersions]) {
    for (const versionId of versions.keys()) {
      if (!isListed(versionId)) {
        versions.delete(versionId);
      }
    }
  }
}

async function readMembers(name: SetName, selected: Selected) {
  const { heads, snapshotId, tasks, cases } = await listMembers(selected);
  keepListed(
    name,
    [...tasks, ...cases].map(({ versionId }) => versionId),
  );
  const unread = tasks.filter(({ versionId }) => !taskVersions.has(versionId)).map(({ taskId }) => taskId);
  const answers = await readWhole({ ...selected, snapshotId }, "taskIds", unread);
  for (const task of answers.flatMap(answer => answer.tasks)) {
    taskVersions.set(task.versionId, task);
  }
  const whole = tasks.flatMap(({ versionId }) => taskVersions.get(versionId) ?? []);
  const byId = new Map(whole.map(task => [task.taskId, task]));
  return { heads, key: snapshotId, value: { snapshotId, tasks: byId, cases } };
}

let lastTurn: Promise<unknown> = Promise.resolve();

/** One after the other, so that what one reads the next need not read again. */
function inTurn<Result>(work: () => Promise<Result>): Promise<Result> {
  const turn = lastTurn.then(work);
  lastTurn = turn.catch(() => undefined);
  return turn;
}

/** The Draft, read again when its snapshot is another one. */
export const draft = followed<Members>({
  keyOf: ({ heads }) => heads.draftId,
  read: () => inTurn(() => readMembers("draft", {})),
});

/** What is live. A change of the settings alone makes another activation live, of the same snapshot. */
export const live = followed<Members>({
  keyOf: ({ liveSnapshotId }) => liveSnapshotId,
  read: ({ heads }) => inTurn(() => readMembers("live", { activationId: heads.liveId })),
});

/**
 * These cases of the Draft whole. One that the Draft has in another version by now is left out, unless the version asked
 * for was read before and is still held.
 */
export const readCases = (cases: readonly CaseVersion[]): Promise<readonly SavedCase[]> =>
  inTurn(async () => {
    const unread = cases.filter(({ versionId }) => !caseVersions.has(versionId)).map(({ caseId }) => caseId);
    for (const one of (await readWhole({}, "caseIds", unread)).flatMap(answer => answer.cases)) {
      caseVersions.set(one.versionId, one);
    }
    return cases.flatMap(({ versionId }) => caseVersions.get(versionId) ?? []);
  });

/** The task of an address, which has its ID or its name: by ID in any of the sets, else by name in the first with it. */
export function taskAt(address: string, ...sets: readonly (Members | undefined)[]) {
  const tasks = sets.map(set => set?.tasks ?? new Map<string, SavedTask>());
  const byId = tasks.map(set => set.get(address)).find(task => task !== undefined);
  return byId ?? tasks.flatMap(set => [...set.values()]).find(({ name }) => name === address);
}
