import { isAdded, owningPaths } from "../tasks/drafted.js";
import type { WorkingTasks } from "../tasks/working.js";

import { taskChanges } from "./overlay.js";
import type { DraftFiles } from "./server.js";
import { revertTaskWords } from "./words.js";

/**
 * What Revert task offers for `task`: its words, and the directories that decide which files are the task's; none
 * while the draft holds no file of its own, or while nobody knows what Published has of the task.
 */
export function revertOffer(
  task: { readonly name: string; readonly path: string },
  files: DraftFiles,
  tasks: Pick<WorkingTasks, "data" | "published">,
) {
  const paths = owningPaths(tasks);
  const count = taskChanges(files, task.path, paths) ?? 0;
  return count === 0 || tasks.published === undefined
    ? undefined
    : { paths, words: revertTaskWords(task.name, count, isAdded(tasks.published, task.path)) };
}
