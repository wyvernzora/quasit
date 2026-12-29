import type { DraftState } from "../draft/store.js";
import type { TaskEntry, TasksAnswer } from "../tasks/entries.js";

import { changedPaths, type Owned } from "./owners.js";

/** The deployed tasks as last read, or why they could not be, and how to read them again. */
export interface TasksRead {
  readonly data?: TasksAnswer;
  readonly error?: string;
  readonly reload: () => void;
}

/** What the review is drawn from. */
export interface Reviewed {
  readonly commit: string;
  /** The deployed tasks, none when they could not be read. */
  readonly listed: readonly TaskEntry[] | undefined;
  /** The draft's changed paths, sorted, with their owners. */
  readonly owned: readonly Owned[];
}

/**
 * The review of `draft` over `commit`, or none until both and the tasks are read. Tasks that could not be read, as those
 * of a deployed commit that does not load, own no path, so that the draft that repairs them can be reviewed.
 */
export function reviewed(
  commit: string | undefined,
  { status, files }: Pick<DraftState, "status" | "files">,
  { data, error }: Omit<TasksRead, "reload">,
): Reviewed | undefined {
  if (commit === undefined || status !== "read" || (data === undefined && error === undefined)) {
    return undefined;
  }
  return { commit, listed: data?.tasks, owned: changedPaths(files, data?.tasks ?? []) };
}
