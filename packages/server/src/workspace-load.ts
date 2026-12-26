import type { OverlayCatalog } from "@quasit/catalog";
import type { Connections } from "@quasit/connections";
import { codes, QuasitError, type TaskRevision } from "@quasit/core";

import { checkNames } from "./mount-names.js";
import { stage } from "./stages.js";
import type { WorkspaceConfig } from "./workspace-config.js";
import { connectionsFrom } from "./workspace-connections.js";
import type { WorkspaceFiles } from "./workspace-files.js";

/** A workspace that passed every check start-up makes, with its connections loaded and open. */
export interface LoadedWorkspace {
  readonly config: WorkspaceConfig;
  /** The catalog every run reads its tasks from, without the mount and task name check that `checkedCatalog` adds. */
  readonly tasks: OverlayCatalog;
  /** The number of tasks the files held when they were read. */
  readonly size: number;
  /** The tasks the files held when they were read, which the workflows are checked against. */
  readonly snapshot: ReadonlyMap<string, TaskRevision>;
  /** Loaded with the server's environment, which contacts nothing. The caller closes them. */
  readonly connections: Connections;
  /** The commit the files were read at, or undefined for a working tree. */
  readonly commit: string | undefined;
}

/**
 * Make every check that decides whether the server can run these files: `onFailure`, `connections.yaml`
 * with its reserved names and the mount and task names. A refusal closes whatever this has loaded before it is thrown.
 */
export async function loadWorkspace(
  files: WorkspaceFiles,
  env: Readonly<Record<string, string | undefined>>,
): Promise<LoadedWorkspace> {
  const { config, tasks } = files;
  const { tasks: snapshot, commit } = files.snapshot;
  if (config.onFailure !== undefined && !snapshot.has(config.onFailure))
    throw new QuasitError(codes.invalid, `quasit.yaml: No task named ${config.onFailure} at /onFailure`);
  const connections = await stage("connections.yaml could not be read", async () =>
    connectionsFrom(await files.connections(), env),
  );
  await checkNames(files.snapshot, connections);
  return { config, tasks, size: snapshot.size, snapshot, connections, commit };
}
