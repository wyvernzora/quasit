import { filesystemCatalog, type GitRepository, type OverlayCatalog } from "@quasit/catalog";

import type { Deployed } from "./connection-problems.js";
import { taskFormats } from "./drivers.js";
import { checkNames } from "./mount-names.js";
import { filesAt } from "./workspace-commit.js";
import { treeSnapshot, type WorkspaceFiles } from "./workspace-files.js";
import { deployedTasks, refusedCatalog } from "./workspace-problem.js";

/** A workspace that passed every check start-up makes, or at start-up one whose files do not load. */
export interface LoadedWorkspace {
  /** The catalog every run reads its tasks from, without the mount and task name check that `checkedCatalog` adds. */
  readonly tasks: OverlayCatalog;
  /** The number of tasks the files held when they were read. */
  readonly size: number;
  /**
   * The tasks and mounts the files held when they were read, which the workflows and connections are checked against:
   * at start-up none, and why, when the files do not load.
   */
  readonly snapshot: Deployed;
  /** The commit the files were read at, or undefined for a working tree. */
  readonly commit: string | undefined;
}

/**
 * Make every check that decides whether the server can run these files: the mount and task names, which the server's
 * own tools and the working `connections` take.
 */
export function loadWorkspace(files: WorkspaceFiles, connections: readonly string[]): LoadedWorkspace {
  const { tasks, snapshot } = files;
  const { commit } = snapshot;
  checkNames(snapshot, connections);
  return { tasks, size: snapshot.tasks.size, snapshot, commit };
}

/** The working tree at `workspace` that start-up runs. Its tasks are read again for every run, so a run fails by itself. */
export async function treeWorkspace(workspace: string): Promise<LoadedWorkspace> {
  const tasks = filesystemCatalog(taskFormats, workspace);
  const snapshot = await deployedTasks(() => treeSnapshot(workspace, tasks), workspace);
  return { tasks, size: snapshot.tasks.size, snapshot, commit: undefined };
}

/** The workspace at `commit` that start-up runs. When its files do not load, a run without an overlay is refused. */
export async function commitWorkspace(repository: GitRepository, commit: string, workspace: string) {
  const files = filesAt(repository, commit);
  const snapshot = await deployedTasks(async () => (await files).snapshot, workspace);
  const tasks = snapshot.problem ? refusedCatalog(snapshot.problem, repository, commit) : (await files).tasks;
  return { tasks, size: snapshot.tasks.size, snapshot, commit } satisfies LoadedWorkspace;
}
