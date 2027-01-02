import { listTaskChanges, type SavedTask, type TaskChange, type TaskChangePage } from "@quasit/api/internal";

import { via } from "../api/client.js";

import { readVersions } from "./members.js";

/** What changed a task, the newest first, as far back as it was read. With `next` while earlier ones follow. */
export type ReadHistory = Readonly<TaskChangePage>;

/** What changed a task: the newest page, or what was read so far with the page that follows it. */
export async function readHistory(taskId: string, soFar?: ReadHistory): Promise<ReadHistory> {
  const after = soFar?.next;
  const { changes, next } = await listTaskChanges(taskId, after === undefined ? {} : { after }, { via });
  return { changes: [...(soFar?.changes ?? []), ...changes], ...(next !== undefined && { next }) };
}

/** The task as a change left it, or null if that took it away. */
async function versionAfter(taskId: string, { activationId, versionId }: TaskChange): Promise<SavedTask | null> {
  if (versionId === null) {
    return null;
  }
  const [version] = await readVersions({ activationId }, [{ taskId, versionId }]);
  if (!version) {
    throw new Error("The server does not have it any more.");
  }
  return version;
}

/** The task before a change and after it, each null where there was none. An earlier change not given is read. */
export async function readBothVersions(taskId: string, change: TaskChange, earlier?: TaskChange | null) {
  const previous =
    earlier === undefined
      ? (await readHistory(taskId, { changes: [], next: change.activationId })).changes[0]
      : earlier;
  return {
    before: previous ? await versionAfter(taskId, previous) : null,
    after: await versionAfter(taskId, change),
  };
}
