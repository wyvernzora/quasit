import {
  type CaseVersion,
  type ReadSelection,
  readSelection,
  type SavedTask,
  type SavedWorkspace,
  type SelectionList,
  type SelectionRead,
} from "@quasit/api/internal";

import { ApiError, via } from "../api/client.js";

import { followed } from "./followed.js";
import { setNameOf } from "./sets.js";

/** The most members that one request may ask for whole. */
const mostAtOnce = 200;

/** A task with what it is called now: the name of its set, if it is in one, and its own. */
export type NamedTask = SavedTask & {
  readonly name: string;
  /** Null for the default set, in which is also what names a set that is gone. */
  readonly setId: string | null;
};

/** One saved set: its tasks whole, by their IDs, and its cases by name alone. */
export interface Members {
  readonly snapshotId: string;
  readonly tasks: ReadonlyMap<string, NamedTask>;
  readonly cases: readonly CaseVersion[];
}

type Selected = Pick<ReadSelection, "activationId" | "snapshotId">;
type SetName = "draft" | "live";

const nothing = { taskIds: [], caseIds: [] };

/**
 * What was read whole, by version. A version never changes and its ID is used once, whatever is restored, so it is read
 * once for as long as a set has it.
 */
const taskVersions = new Map<string, SavedTask>();
const listedVersions = new Map<SetName, ReadonlySet<string>>();

const isTooLarge = (error: unknown) => error instanceof ApiError && error.details.reason === "selection_too_large";

/** Read tasks whole, in halves where they are too large for one answer. */
async function readWhole(selected: Selected, ids: readonly string[]): Promise<SelectionRead[]> {
  if (ids.length === 0) {
    return [];
  }
  try {
    if (ids.length <= mostAtOnce) {
      return [await readSelection({ ...nothing, ...selected, taskIds: [...ids] }, { via })];
    }
  } catch (error) {
    if (!isTooLarge(error) || ids.length === 1) {
      throw error;
    }
  }
  const middle = Math.ceil(ids.length / 2);
  const first = await readWhole(selected, ids.slice(0, middle));
  return [...first, ...(await readWhole(selected, ids.slice(middle)))];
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
  for (const versionId of taskVersions.keys()) {
    if (!isListed(versionId)) {
      taskVersions.delete(versionId);
    }
  }
}

/** What is listed as a task, whole. */
function namedTask({ name, setId, versionId }: SelectionList["tasks"][number], now: SavedWorkspace): NamedTask[] {
  const task = taskVersions.get(versionId);
  const set = setNameOf(setId, now);
  const label = set === null ? { name, setId: null } : { name: set + "/" + name, setId };
  return task ? [{ ...task, ...label }] : [];
}

/** Which snapshot was read, and as of which change of a name. */
const keyFor = (snapshotId: string, { heads }: SavedWorkspace) => snapshotId + "/" + heads.labelSeq;

async function readMembers(name: SetName, now: SavedWorkspace, selected: Selected) {
  const { heads, snapshotId, tasks, cases } = await listMembers(selected);
  keepListed(
    name,
    tasks.map(({ versionId }) => versionId),
  );
  const unread = tasks.filter(({ versionId }) => !taskVersions.has(versionId)).map(({ taskId }) => taskId);
  const answers = await readWhole({ ...selected, snapshotId }, unread);
  for (const task of answers.flatMap(answer => answer.tasks)) {
    taskVersions.set(task.versionId, task);
  }
  const byId = new Map(tasks.flatMap(listed => namedTask(listed, now)).map(task => [task.taskId, task]));
  return { heads, key: keyFor(snapshotId, now), value: { snapshotId, tasks: byId, cases } };
}

let lastTurn: Promise<unknown> = Promise.resolve();

/** One after the other, so that what one reads the next need not read again. */
function inTurn<Result>(work: () => Promise<Result>): Promise<Result> {
  const turn = lastTurn.then(work);
  lastTurn = turn.catch(() => undefined);
  return turn;
}

interface TaskVersion {
  readonly taskId: string;
  readonly versionId: string;
}

/**
 * Tasks whole as the given versions: those that are held, and the rest by what the selected set has. A version that
 * this set has no more is left out.
 */
export const readVersions = (selected: Selected, wanted: readonly TaskVersion[]): Promise<SavedTask[]> =>
  inTurn(async () => {
    const held = wanted.flatMap(({ versionId }) => taskVersions.get(versionId) ?? []);
    const unread = wanted.filter(({ versionId }) => !taskVersions.has(versionId)).map(({ taskId }) => taskId);
    const read = (await readWhole(selected, unread)).flatMap(({ tasks }) => tasks);
    const versionIds = new Set(wanted.map(({ versionId }) => versionId));
    return [...held, ...read.filter(({ versionId }) => versionIds.has(versionId))];
  });

/** The Draft, read again when its snapshot is another one or something has another name. */
export const draft = followed<Members>({
  keyOf: now => keyFor(now.heads.draftId, now),
  read: now => inTurn(() => readMembers("draft", now, {})),
});

/** What is live. A change of the settings alone makes another activation live, of the same snapshot. */
export const live = followed<Members>({
  keyOf: now => keyFor(now.liveSnapshotId, now),
  read: now => inTurn(() => readMembers("live", now, { activationId: now.heads.liveId })),
});

/** The task of an address, which has its ID or its name: by ID in any of the sets, else by name in the first with it. */
export function taskAt(address: string, ...sets: readonly (Members | undefined)[]) {
  const tasks = sets.map(set => set?.tasks ?? new Map<string, NamedTask>());
  const byId = tasks.map(set => set.get(address)).find(task => task !== undefined);
  return byId ?? tasks.flatMap(set => [...set.values()]).find(({ name }) => name === address);
}
