import { type GitRepository, overlaidCommit, type OverlayCatalog, type WorkspaceSnapshot } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

import { relativeMessage, workspaceRoots } from "../check/diagnostics.js";
import type { Deployed } from "../connections/problems.js";
import { taskFormats } from "../server/drivers.js";
import { checkNames } from "../check/mount-names.js";

import { gitFailed, unreadableMessage } from "./repository-read.js";

/** Why the server runs no task: the workspace's files do not load, as the catalog or the name check says. */
export interface WorkspaceProblem {
  readonly path: "/workspace";
  readonly code: "workspace_invalid";
  readonly message: string;
}

/**
 * The tasks and mounts that `read` gives, with the check start-up makes on their names, or none and why when their
 * content does not load: the catalog's `invalid` refusal, or a mount or task name the server's own tools take. The
 * message names each file of a working tree at `workspace` by its path from the root, never by a path on the server's
 * disk. A git command that failed is such a refusal too, but its message is a fixed sentence, since git's can name
 * paths on disk. Any other failure is one to read the workspace, and is rethrown.
 */
export async function deployedTasks(read: () => Promise<WorkspaceSnapshot>, workspace: string): Promise<Deployed> {
  try {
    const snapshot = await read();
    checkNames(snapshot, []);
    return snapshot;
  } catch (error) {
    if (!(error instanceof QuasitError) || error.code !== codes.invalid) {
      throw error;
    }
    const message = gitFailed(error)
      ? unreadableMessage
      : relativeMessage(error.message, await workspaceRoots(workspace));
    return { tasks: new Map(), mounts: [], problem: { path: "/workspace", code: "workspace_invalid", message } };
  }
}

/**
 * The catalog of a commit whose files do not load: a snapshot is refused with the message of `problem`, and a load
 * under an overlay loads the commit with the overlay, judged by itself, as over a working tree.
 */
export function refusedCatalog(problem: WorkspaceProblem, repository: GitRepository, commit: string): OverlayCatalog {
  return {
    snapshot: () => Promise.reject(new QuasitError(codes.invalid, problem.message)),
    overlaid: (overlay, options) => overlaidCommit(taskFormats, repository, commit, { overlay, options }),
  };
}
