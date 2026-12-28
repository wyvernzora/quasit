import type { GitRepository, TreeEntry } from "../../git/repository.js";
import type { Tree } from "../../task/source.js";
import { submoduleStore } from "../submodule-store.js";

import { treeSource } from "./source.js";

interface Mounting {
  readonly markers: readonly string[];
  /** Whether the path already crossed a submodule entry. */
  readonly crossed: boolean;
}

/** The first prefix of `path`, component by component, that `entries` does not hold, or `path` when it holds all. */
function firstUnlistedPrefix(entries: readonly TreeEntry[], path: string) {
  const parts = path.split("/");
  const depth = parts.findIndex(
    (_, index) => !entries.some(entry => entry.path === parts.slice(0, index + 1).join("/")),
  );
  return parts.slice(0, depth < 0 ? parts.length : depth + 1).join("/");
}

/** Why `path` cannot be mounted when its component `next` is `entry`, which is neither a tree nor a submodule entry. */
function unmountable(entry: TreeEntry | undefined, next: string, path: string, prefix: string) {
  if (entry?.mode === "120000") {
    return new Error("Symlink not allowed: " + prefix + next);
  }
  return new Error((entry && next === path ? "Expected a directory: " : "No such directory: ") + prefix + path);
}

/**
 * The tree at `path` in a commit. Each component must be a directory there, except that one may be a submodule
 * entry: the rest of the path is then read inside the submodule's own store at exactly the commit it records.
 */
export async function mountTree(
  repository: GitRepository,
  commit: string,
  path: string,
  mounting: Mounting,
): Promise<Tree> {
  const prefix = commit.slice(0, 12) + ":";
  // With -t, ls-tree lists each tree on the way to the path, then the path's own tree and all below it.
  const entries = await repository.tree(commit, path || ".");
  if (!path || entries.some(entry => entry.path === path && entry.mode === "040000")) {
    return treeSource(repository, commit, { root: path, entries }, mounting.markers);
  }
  const next = firstUnlistedPrefix(entries, path);
  const entry =
    entries.find(found => found.path === next) ??
    (await repository.tree(commit, next)).find(found => found.path === next);
  if (entry?.mode !== "160000") {
    throw unmountable(entry, next, path, prefix);
  }
  if (mounting.crossed) {
    throw new Error("A mount may cross only one submodule entry: " + prefix + next);
  }
  const store = await submoduleStore(repository, next, entry.object);
  return mountTree(store, entry.object, path.slice(next.length + 1), { markers: mounting.markers, crossed: true });
}
