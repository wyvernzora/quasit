import { codes, inMemoryCatalog, QuasitError, type TaskCatalog } from "@quasit/core";

import { gitWorkspace } from "./git-workspace.js";
import type { GitRepository } from "./repository.js";
import { markers as markersOf, message, type Formats } from "./tasks.js";
import { loadWorkspace, type WorkspaceCatalog } from "./workspace.js";

/** Load the tasks/ tree and every mount at one commit, rejecting as `gitCatalog` does, with each task's files. */
export async function loadCommit(formats: Formats, repository: GitRepository, commit: string) {
  const resolved = await repository.resolve(commit);
  const root = resolved.slice(0, 12) + ":tasks";
  let catalog: TaskCatalog;
  let loaded: Awaited<ReturnType<typeof loadWorkspace>>;
  try {
    const names = markersOf(formats);
    loaded = await loadWorkspace(formats, gitWorkspace(repository, resolved, names), names);
    catalog = inMemoryCatalog(loaded.tasks, resolved);
  } catch (error) {
    if (error instanceof QuasitError) throw error;
    throw new QuasitError(codes.invalid, root + ": " + message(error));
  }
  await catalog.snapshot();
  return { catalog, mounts: loaded.mounts, files: loaded.files };
}

/**
 * Load the tasks/ tree and every mount at one commit, eagerly and once: a commit never changes, so there is
 * nothing to refresh. Every snapshot returns those tasks and the commit's full object name.
 */
export async function gitCatalog(
  formats: Formats,
  repository: GitRepository,
  commit: string,
): Promise<WorkspaceCatalog> {
  const { catalog, mounts } = await loadCommit(formats, repository, commit);
  return { snapshot: async () => ({ ...(await catalog.snapshot()), mounts }) };
}
