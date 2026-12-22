import { gitCatalog, gitRepository, type GitRepository, rootFile } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

import { taskFormats } from "./drivers.js";
import { stage } from "./stages.js";
import { workspaceConfig } from "./workspace-config.js";
import type { WorkspaceFiles } from "./workspace-files.js";

/** Refuse a shallow repository, which answers ancestry wrongly near its boundary. */
export async function refuseShallow(repository: GitRepository, workspace: string) {
  if (await stage("The workspace repository could not be read", () => repository.shallow()))
    throw new QuasitError(
      codes.invalid,
      `${workspace} is a shallow clone, and ancestry cannot be trusted in a shallow repository: the clone must be complete`,
    );
}

/** The git repository at `workspace`, which must not be shallow. */
export async function commitRepository(workspace: string) {
  const repository = await stage("The workspace repository could not be opened", () => gitRepository(workspace));
  await refuseShallow(repository, workspace);
  return repository;
}

/**
 * Every file at `commit`, and none from a working tree, so the server runs exactly what was committed, whatever the
 * working tree holds.
 */
export async function filesAt(repository: GitRepository, commit: string): Promise<WorkspaceFiles> {
  const config = await stage("quasit.yaml could not be read", async () =>
    workspaceConfig(await rootFile(repository, commit, "quasit.yaml")),
  );
  const tasks = await stage("The tasks could not be read", () => gitCatalog(taskFormats, repository, commit));
  const snapshot = await stage("The tasks could not be read", () => tasks.snapshot());
  return { config, tasks, snapshot, connections: () => rootFile(repository, commit, "connections.yaml") };
}
