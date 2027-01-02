import type { SavedTask, SaveRequest } from "@quasit/api/internal";

import type { Members, NamedTask } from "../../saved/members.js";
import { changedKeys, valuesOf } from "../task-values.js";

/** A saved test case, with its version as it is live and in the draft, null where it is not. */
interface SavedCase {
  readonly caseId: string;
  readonly name: string;
  readonly before: string | null;
  readonly after: string | null;
}

/** What the draft makes of one task and of its saved test cases. */
export interface TaskChange {
  readonly taskId: string;
  readonly name: string;
  /** As it is live, or null for one that is not. */
  readonly before: NamedTask | null;
  /** As the draft has it, or null for one that it deletes. */
  readonly after: NamedTask | null;
  /** The fields that differ, as the server names them. */
  readonly fields: readonly string[];
  /** The cases that differ. */
  readonly changedCases: readonly SavedCase[];
  /** All that the task has in the draft, which the server holds a removal to. */
  readonly draftCases: Members["cases"];
}

/** The cases that the task has in either set and that are not the same in both. */
function changedCases(taskId: string, draft: Members, live: Members): SavedCase[] {
  const versionIn = (set: Members, caseId: string) => set.cases.find(one => one.caseId === caseId)?.versionId ?? null;
  const own = [...live.cases, ...draft.cases].filter(one => one.taskId === taskId);
  const names = new Map(own.map(({ caseId, name }) => [caseId, name]));
  return [...names]
    .map(([caseId, name]) => ({ caseId, name, before: versionIn(live, caseId), after: versionIn(draft, caseId) }))
    .filter(({ before, after }) => before !== after);
}

/** The fields in which two versions of a task differ, as the server names them. */
export function changedFields(before: SavedTask, after: SavedTask) {
  const fields: string[] = changedKeys(valuesOf(before), valuesOf(after));
  return before.driver === after.driver ? fields : [...fields, "driver"];
}

/** A task as it is in both sets, or nothing for one that neither has. */
export function taskChange(taskId: string, draft: Members, live: Members): TaskChange | undefined {
  const before = live.tasks.get(taskId) ?? null;
  const after = draft.tasks.get(taskId) ?? null;
  const name = (after ?? before)?.name;
  if (name === undefined) {
    return undefined;
  }
  return {
    ...{ taskId, name, before, after },
    fields: before && after ? changedFields(before, after) : [],
    changedCases: changedCases(taskId, draft, live),
    draftCases: draft.cases.filter(one => one.taskId === taskId),
  };
}

/** Whether the draft has anything of it otherwise than it is live. */
export const isDrafted = ({ before, after, fields, changedCases: cases }: TaskChange) =>
  !before || !after || fields.length > 0 || cases.length > 0;

const casesSeen = ({ draftCases }: TaskChange) => draftCases.map(({ caseId, versionId }) => ({ caseId, versionId }));

const taskSeen = ({ taskId, after }: TaskChange) => (after ? [{ taskId, versionId: after.versionId }] : []);

/** What has a task go from the draft with its cases, by the versions that were seen. */
export const deleteEdits = (change: TaskChange): Pick<SaveRequest, "edits" | "versions"> => ({
  versions: taskSeen(change),
  edits: [{ op: "deleteTask", taskId: change.taskId, cases: casesSeen(change), confirm: true }],
});

/**
 * What puts a task and its cases back as they are live, by the versions that were seen. One that is not live goes, which
 * takes its cases along.
 */
export function dropEdits(change: TaskChange): Pick<SaveRequest, "edits" | "versions"> {
  const { taskId, before } = change;
  const liveVersionId = before?.versionId ?? null;
  const putBack = before ? change.changedCases : [];
  return {
    versions: [
      ...taskSeen(change),
      ...putBack.flatMap(({ caseId, after: versionId }) => (versionId === null ? [] : [{ caseId, versionId }])),
    ],
    edits: [
      { op: "discardTask", taskId, liveVersionId, cases: casesSeen(change), confirm: true },
      ...putBack.map(one => ({
        ...{ op: "discardCase" as const, caseId: one.caseId, liveVersionId: one.before, confirm: true },
      })),
    ],
  };
}
