import type { Overlay } from "../overlay/parse.js";
import { caseDirectory, checkPath } from "../overlay/path.js";
import { decode } from "../task/source.js";
import type { Workspace } from "../workspace/load.js";

/** What a load under an overlay reads beyond the tasks. */
export interface OverlaidOptions {
  /** Read the case files of the workspace's own tasks, as `OverlaidSnapshot.cases`. */
  readonly cases?: boolean;
  /**
   * Leave out each of the workspace's own directories whose task does not load, and name them as
   * `OverlaidSnapshot.unloaded`, where any other load rejects at the first.
   */
  readonly unloaded?: boolean;
}

/**
 * The text of a case file's bytes, or undefined when they are no text an overlay could hold, such as an empty file:
 * such a file is not listed, while an overlay may still replace or delete it.
 */
export function caseFileText(bytes: Uint8Array, file: string) {
  try {
    return decode(bytes, file);
  } catch {
    return undefined;
  }
}

/** Whether an overlay may name a case file's path, which a task in a namespace named `cases` cannot be on. */
function addressable(path: string) {
  try {
    return checkPath(path, []);
  } catch {
    return false;
  }
}

/**
 * The case files of the tasks at `directories`, paths below tasks/ of tasks the load found there, as the overlay
 * leaves them: each that an overlay may name, by its path from the workspace root, sorted. A case is read, never
 * loaded or checked.
 */
export async function overlaidCases(workspace: Workspace, directories: readonly string[], overlay?: Overlay) {
  const cases = await workspace.cases(directories);
  for (const path of cases.keys()) {
    if (!addressable(path)) {
      cases.delete(path);
    }
  }
  for (const [path, text] of overlay ?? []) {
    if (caseDirectory(path) === undefined) {
      continue;
    }
    if (text === null) {
      cases.delete(path);
    } else {
      cases.set(path, text);
    }
  }
  return new Map([...cases].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
