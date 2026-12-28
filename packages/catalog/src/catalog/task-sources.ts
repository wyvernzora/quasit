import type { GitRepository } from "../git/repository.js";
import type { Formats, TaskFile } from "../task/load.js";

import { loadCommit } from "./git.js";

/**
 * The files that define every task at `commit`, by task name, each manifest first, as the load read them. The whole
 * commit is loaded as `gitCatalog` loads it, mounts included, so a task is found exactly as a snapshot would find it,
 * and a commit that does not load rejects as it would.
 */
export async function taskSources(
  formats: Formats,
  repository: GitRepository,
  commit: string,
): Promise<ReadonlyMap<string, readonly TaskFile[]>> {
  return (await loadCommit(formats, repository, commit)).files;
}
