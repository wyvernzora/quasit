import { join } from "node:path";

import { filesystemCatalog, type WorkspaceCatalog, type WorkspaceSnapshot } from "@quasit/catalog";

import { taskFormats } from "./drivers.js";
import { optionalText } from "./optional-text.js";
import { stage } from "./stages.js";
import { workspaceConfig, type WorkspaceConfig } from "./workspace-config.js";

/** What a workspace holds at start-up, read for the checks that start-up makes before it opens anything. */
export interface WorkspaceFiles {
  readonly config: WorkspaceConfig;
  /** The catalog that every run reads its tasks from. */
  readonly tasks: WorkspaceCatalog;
  /** The tasks at start-up, from which the triggers are read. */
  readonly snapshot: WorkspaceSnapshot;
  /** The text of `connections.yaml`, or undefined without one. Start-up reads it once the tasks have been checked. */
  connections(): Promise<string | undefined>;
}

/** The working tree at `workspace`, whose tasks are read again for every run. */
export async function treeFiles(workspace: string): Promise<WorkspaceFiles> {
  const config = await stage("quasit.yaml could not be read", async () =>
    workspaceConfig(await optionalText(join(workspace, "quasit.yaml"))),
  );
  const tasks = filesystemCatalog(taskFormats, workspace);
  const snapshot = await stage("The tasks could not be read", () => tasks.snapshot());
  return { config, tasks, snapshot, connections: () => optionalText(join(workspace, "connections.yaml")) };
}
