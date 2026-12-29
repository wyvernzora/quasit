import type { Files } from "../../api/client.js";
import { directoryOf } from "../../tasks/directory.js";
import { shortName } from "../../tasks/sets.js";

/** A file a commit changed: its label, its name in the task's directory, and its text before and after, when it had one. */
export interface FileChange {
  readonly label: string;
  readonly name: string;
  readonly before?: string;
  readonly after?: string;
}

/**
 * The files under a task's directory that differ between `before`, the files of the commit compared with, or
 * `undefined` when there is none and every file is new, and `after`: added, removed and changed, by path. A file the
 * same in both is left out. Each is labelled by the task's short name and its path in the directory.
 */
export function changedFiles(task: string, before: Files | undefined, after: Files): FileChange[] {
  const prefix = directoryOf(task) + "/";
  const paths = new Set([...Object.keys(before ?? {}), ...Object.keys(after)].filter(path => path.startsWith(prefix)));
  return [...paths]
    .sort()
    .filter(path => before?.[path] !== after[path])
    .map(path => {
      const name = path.slice(prefix.length);
      const old = before?.[path];
      const now = after[path];
      return {
        label: shortName(task) + "/" + name,
        name,
        ...(old !== undefined && { before: old }),
        ...(now !== undefined && { after: now }),
      };
    });
}
