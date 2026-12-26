import type { OverlayCatalog, WorkspaceSnapshot } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

import { relativeMessage, workspaceRoots } from "./check-diagnostics.js";
import type { Deployed } from "./connection-problems.js";
import { checkNames } from "./mount-names.js";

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
 * disk. Any other failure is one to read the workspace, and is rethrown.
 */
export async function deployedTasks(read: () => Promise<WorkspaceSnapshot>, workspace: string): Promise<Deployed> {
  try {
    const snapshot = await read();
    checkNames(snapshot, []);
    return snapshot;
  } catch (error) {
    if (!(error instanceof QuasitError) || error.code !== codes.invalid) throw error;
    const message = relativeMessage(error.message, await workspaceRoots(workspace));
    return { tasks: new Map(), mounts: [], problem: { path: "/workspace", code: "workspace_invalid", message } };
  }
}

/** The catalog of a commit whose files do not load: every load is refused with the message of `problem`. */
export function refusedCatalog(problem: WorkspaceProblem): OverlayCatalog {
  const refuse = () => Promise.reject(new QuasitError(codes.invalid, problem.message));
  return { snapshot: refuse, overlaid: refuse };
}
