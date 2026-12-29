import type { DraftState } from "../draft/store.js";
import { owningTasks, pathsOf } from "../tasks/drafted.js";
import { isUnloaded, type TaskEntry } from "../tasks/entries.js";
import type { WorkingTasks } from "../tasks/working.js";

import { changedPaths, type Owned } from "./owners.js";

/** The working state's tasks as last read, or why they could not be, and how to read them again. */
export interface TasksRead extends Pick<WorkingTasks, "data" | "published" | "error"> {
  readonly reload: () => void;
}

/** What the review is drawn from. */
export interface Reviewed {
  readonly commit: string;
  /** The tasks that own the changed paths, those the draft deletes included, none when they could not be read. */
  readonly listed: readonly TaskEntry[] | undefined;
  /** `listed` when each of them loads, which tells what the changes reach: what one that does not binds is not known. */
  readonly binding: readonly TaskEntry[] | undefined;
  /** The draft's changed paths, sorted, with their owners. */
  readonly owned: readonly Owned[];
}

/**
 * The review of `draft` over `commit`, or none until both and the tasks are read. Tasks that could not be read own no
 * path, so that a draft that repairs what keeps them from being read can be reviewed.
 */
export function reviewed(
  commit: string | undefined,
  { status, files }: Pick<DraftState, "status" | "files">,
  tasks: Omit<TasksRead, "reload">,
): Reviewed | undefined {
  if (commit === undefined || status !== "read" || (tasks.data === undefined && tasks.error === undefined)) {
    return undefined;
  }
  const listed = tasks.data && owningTasks(tasks, files);
  const binding = listed?.some(isUnloaded) ? undefined : listed;
  return { commit, listed, binding, owned: changedPaths(files, pathsOf(listed ?? [])) };
}
