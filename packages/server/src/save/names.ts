import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { codes, QuasitError } from "@quasit/core";

/**
 * A name as a disk that ignores case compares it, folded through upper case so that a letter such as the long s, which
 * has no lower case of its own, meets the one it folds to. An overlay names directories in ASCII alone, and no
 * normalisation makes a name of the disk equal to an ASCII name that case folding leaves apart, so there is nothing
 * more to fold.
 */
const folded = (name: string) => name.toUpperCase().toLowerCase();

/** The names in `directory`, a path from `root`, or undefined when it does not exist. */
async function names(root: string, directory: string) {
  try {
    return await readdir(join(root, directory));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/** The path that `at`, new at `part`, differs from only in case: an existing name or a new step of the same save. */
function clashOf(existing: string[] | undefined, part: string, at: string, fresh: ReadonlyMap<string, string>) {
  const twin = existing?.find(name => folded(name) === folded(part));
  return twin === undefined ? fresh.get(folded(at)) : at.slice(0, -part.length) + twin;
}

/**
 * Refuse a save with a path that a disk which ignores case would take for another. The load
 * under the overlay compares paths exactly, so on such a disk `tasks/Foo/task.md` would overwrite `tasks/foo`, unseen.
 * Each step of each path is compared with the names its existing parent holds: the same name is that entry, and one
 * equal only once folded is refused. A step that does not exist yet is new, and two new steps of one save that fold to
 * the same path are refused too.
 */
export async function refuseFolded(root: string, paths: Iterable<string>) {
  const listed = new Map<string, Promise<string[] | undefined>>();
  const fresh = new Map<string, string>();
  for (const path of paths) {
    let parent = "";
    for (const part of path.split("/")) {
      const at = parent ? parent + "/" + part : part;
      if (!listed.has(parent)) {
        listed.set(parent, names(root, parent));
      }
      const existing = await listed.get(parent);
      parent = at;
      if (existing?.includes(part)) {
        continue;
      }
      const clash = clashOf(existing, part, at, fresh);
      if (clash !== undefined && clash !== at) {
        throw new QuasitError(
          codes.invalid,
          `Overlay ${JSON.stringify(path)}: ${at} differs from ${clash} only in case`,
        );
      }
      fresh.set(folded(at), at);
    }
  }
}
