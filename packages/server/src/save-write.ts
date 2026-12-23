import { randomUUID } from "node:crypto";
import { mkdir, realpath, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";

import type { Overlay } from "@quasit/catalog";

import { guardTarget } from "./save-guard.js";
import { refuseLeftovers } from "./save-leftovers.js";
import { refuseFolded } from "./save-names.js";

/** The roots of the workspace's own tasks, which stay even when emptied, as a load needs `tasks/`. */
const roots = new Set(["tasks", "workflows"]);

/** Remove `directory`, a path from `root`, and each parent below a root, as long as each is empty. */
async function removeEmptied(root: string, directory: string) {
  for (let at = directory; !roots.has(at); at = posix.dirname(at)) {
    try {
      await rmdir(join(root, at));
    } catch {
      return;
    }
  }
}

/**
 * Write an overlay into the working tree at `workspace`: a text replaces or creates its file, written under a temporary
 * name in its directory and renamed over it, and `null` deletes it, removing the directories that leaves empty. Every
 * path is checked before anything is written, so a refusal writes nothing; a failure part way is not undone, but leaves
 * no temporary file.
 */
export async function writeOverlay(workspace: string, overlay: Overlay) {
  const root = await realpath(workspace);
  const { dev } = await stat(root);
  const existing = new Set<string>();
  for (const [path, text] of overlay) if ((await guardTarget(root, dev, path)) && text === null) existing.add(path);
  await refuseFolded(root, overlay.keys());
  await refuseLeftovers(root, overlay, existing);
  for (const [path, text] of overlay) {
    const target = join(root, path);
    if (text === null) {
      await rm(target, { force: true });
      continue;
    }
    await mkdir(dirname(target), { recursive: true });
    const temporary = join(dirname(target), "." + posix.basename(path) + "." + randomUUID() + ".tmp");
    try {
      await writeFile(temporary, text, { flag: "wx" });
      await rename(temporary, target);
    } catch (error) {
      // The failure is the one to report; the temporary file is only tidied up after it.
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }
  const deleted = [...existing].map(path => posix.dirname(path));
  // The deepest first, so that a namespace a removal empties is removed too.
  for (const directory of deleted.sort((a, b) => b.length - a.length)) await removeEmptied(root, directory);
}
