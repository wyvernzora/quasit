import type { OverlayCatalog, WorkspaceSnapshot } from "@quasit/catalog";

import { checkNames } from "./mount-names.js";
import type { WorkspaceFiles } from "./workspace-files.js";

/** A workspace that passed every check start-up makes. */
export interface LoadedWorkspace {
  /** The catalog every run reads its tasks from, without the mount and task name check that `checkedCatalog` adds. */
  readonly tasks: OverlayCatalog;
  /** The number of tasks the files held when they were read. */
  readonly size: number;
  /** The tasks and mounts the files held when they were read, which the workflows and connections are checked against. */
  readonly snapshot: WorkspaceSnapshot;
  /** The commit the files were read at, or undefined for a working tree. */
  readonly commit: string | undefined;
}

/**
 * Make every check that decides whether the server can run these files: the mount and task names, which the server's
 * own tools and the working `connections` take.
 */
export function loadWorkspace(files: WorkspaceFiles, connections: readonly string[] = []): LoadedWorkspace {
  const { tasks, snapshot } = files;
  const { commit } = snapshot;
  checkNames(snapshot, connections);
  return { tasks, size: snapshot.tasks.size, snapshot, commit };
}
