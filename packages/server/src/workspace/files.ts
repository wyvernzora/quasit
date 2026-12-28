import { readdir } from "node:fs/promises";

import type { OverlayCatalog, WorkspaceSnapshot } from "@quasit/catalog";

import { stage } from "../server/stages.js";

/** What a workspace holds at start-up, read for the checks that start-up makes before it opens anything. */
export interface WorkspaceFiles {
  /** The catalog that every run reads its tasks from. */
  readonly tasks: OverlayCatalog;
  /** The tasks at start-up, from which the triggers are read. */
  readonly snapshot: WorkspaceSnapshot;
}

/**
 * The tasks of the working tree at `workspace` now, from its catalog `tasks`. The catalog refuses a directory it cannot
 * read as it refuses a file that does not parse, so the directory is opened first: one that cannot be opened is a
 * failure to read the workspace, never a refusal of its files.
 */
export async function treeSnapshot(workspace: string, tasks: OverlayCatalog) {
  await stage("The workspace could not be opened", () => readdir(workspace));
  return stage("The tasks could not be read", () => tasks.snapshot());
}
