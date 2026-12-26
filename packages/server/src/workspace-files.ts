import { filesystemCatalog, type OverlayCatalog, type WorkspaceSnapshot } from "@quasit/catalog";

import { taskFormats } from "./drivers.js";
import { stage } from "./stages.js";

/** What a workspace holds at start-up, read for the checks that start-up makes before it opens anything. */
export interface WorkspaceFiles {
  /** The catalog that every run reads its tasks from. */
  readonly tasks: OverlayCatalog;
  /** The tasks at start-up, from which the triggers are read. */
  readonly snapshot: WorkspaceSnapshot;
}

/** The working tree at `workspace`, whose tasks are read again for every run. */
export async function treeFiles(workspace: string): Promise<WorkspaceFiles> {
  const tasks = filesystemCatalog(taskFormats, workspace);
  const snapshot = await stage("The tasks could not be read", () => tasks.snapshot());
  return { tasks, snapshot };
}
