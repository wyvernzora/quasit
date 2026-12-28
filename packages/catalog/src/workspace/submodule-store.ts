import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { gitDirectory, type GitRepository } from "../git/repository.js";

/**
 * Find the object store of the submodule at `path` that holds `commit`, without `.gitmodules` or a working tree.
 * Git keeps a submodule's store under `<git directory>/modules/<name>`, and a linked worktree's under
 * `<git directory>/worktrees/<worktree>/modules/<name>`, as a sidecar that checks out one worktree per commit leaves
 * it. The name is taken to equal the path, which is git's default.
 */
export async function submoduleStore(repository: GitRepository, path: string, commit: string) {
  const { directory } = repository;
  const worktrees = await readdir(join(directory, "worktrees")).catch(() => []);
  const candidates = [
    join(directory, "modules", path),
    ...worktrees.sort().map(worktree => join(directory, "worktrees", worktree, "modules", path)),
  ];
  for (const candidate of candidates) {
    const store = await gitDirectory(candidate).catch(() => undefined);
    // Only the commit itself: resolving peels a tag, and a full name could match as a prefix in a longer format.
    const found = await store?.resolve(commit).catch(() => undefined);
    if (store && found === commit) {
      return store;
    }
  }
  throw new Error(
    `No store of the submodule at ${path} holds its commit ${commit.slice(0, 12)}: ` +
      "the submodule must be cloned with its name equal to its path",
  );
}
