import { codes, inMemoryCatalog, QuasitError, type TaskCatalog } from "@quasit/core";

import { gitWorkspace } from "../workspace/git.js";
import type { Overlay } from "../overlay/parse.js";
import type { OverlayCatalog } from "../overlay/roots.js";
import type { GitRepository } from "../git/repository.js";
import { errorMessage, markerFiles, type Formats } from "../task/load.js";
import { loadWorkspace, type OverlaidLoad } from "../workspace/load.js";
import type { OverlaidOptions } from "../case/overlaid.js";

/**
 * Load the tasks/ tree and every mount at one commit, rejecting as `gitCatalog` does, with each task's files, under
 * an overlay if one is given.
 */
export async function loadCommit(
  formats: Formats,
  repository: GitRepository,
  commit: string,
  overlaid: OverlaidLoad = {},
) {
  const resolved = await repository.resolve(commit);
  const root = resolved.slice(0, 12) + ":tasks";
  let catalog: TaskCatalog;
  let loaded: Awaited<ReturnType<typeof loadWorkspace>>;
  try {
    const markers = markerFiles(formats);
    loaded = await loadWorkspace({ formats, markers }, gitWorkspace(repository, resolved, markers), overlaid);
    catalog = inMemoryCatalog(loaded.tasks, resolved);
  } catch (error) {
    if (error instanceof QuasitError) {
      throw error;
    }
    throw new QuasitError(codes.invalid, root + ": " + errorMessage(error));
  }
  await catalog.snapshot();
  const { mounts, files, directories, cases } = loaded;
  return { catalog, mounts, files, directories, ...(cases && { cases }) };
}

/**
 * Load the tasks/ tree and every mount at `commit` under `overlay`, afresh, as `gitCatalog`'s `overlaid` does. The
 * commit's own files need not load, so an overlay can be judged by itself over a commit that does not.
 */
export async function overlaidCommit(
  formats: Formats,
  repository: GitRepository,
  commit: string,
  overlay: Overlay,
  options?: OverlaidOptions,
) {
  const { catalog, ...loaded } = await loadCommit(formats, repository, commit, { overlay, options });
  return { ...(await catalog.snapshot()), ...loaded };
}

/**
 * Load the tasks/ tree and every mount at one commit, eagerly and once: a commit never changes, so there is
 * nothing to refresh. Every snapshot returns those tasks and the commit's full object name. A load under an overlay
 * reads that commit afresh each time and names it too.
 */
export async function gitCatalog(formats: Formats, repository: GitRepository, commit: string): Promise<OverlayCatalog> {
  const { catalog, mounts } = await loadCommit(formats, repository, commit);
  const { commit: resolved = commit } = await catalog.snapshot();
  return {
    snapshot: async () => ({ ...(await catalog.snapshot()), mounts }),
    overlaid: (overlay, options) => overlaidCommit(formats, repository, resolved, overlay, options),
  };
}
