import { gitCatalog, gitRepository, rootFile } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

import { taskFormats } from "./drivers.js";
import { stage } from "./stages.js";
import { workspaceConfig } from "./workspace-config.js";
import type { WorkspaceFiles } from "./workspace-files.js";

/**
 * The commit that `ref` names in the git repository at `workspace`, resolved once. Every file is read from that commit
 * and none from a working tree, so the server runs exactly what was committed, whatever the working tree holds. A
 * shallow repository answers ancestry wrongly near its boundary, so it is refused.
 */
export async function commitFiles(workspace: string, ref: string): Promise<WorkspaceFiles> {
  const repository = await stage("The workspace repository could not be opened", () => gitRepository(workspace));
  if (await stage("The workspace repository could not be read", () => repository.shallow()))
    throw new QuasitError(
      codes.invalid,
      `${workspace} is a shallow clone, and ancestry cannot be trusted in a shallow repository: the clone must be complete`,
    );
  const commit = await stage("The ref could not be resolved", () => repository.resolve(ref));
  const config = await stage("quasit.yaml could not be read", async () =>
    workspaceConfig(await rootFile(repository, commit, "quasit.yaml")),
  );
  const tasks = await stage("The tasks could not be read", () => gitCatalog(taskFormats, repository, commit));
  const snapshot = await stage("The tasks could not be read", () => tasks.snapshot());
  return { config, tasks, snapshot, connections: () => rootFile(repository, commit, "connections.yaml") };
}
