import { codes, QuasitError } from "@quasit/core";

import { connectionHolder } from "./connection-holder.js";
import { deployedCommit, storeDeployed } from "./deployment.js";
import type { ServerHost } from "./server-host.js";
import { type HistoryChoice, openStores } from "./server-stores.js";
import { settingsFile } from "./settings-file.js";
import { settingsKeeper } from "./settings-keeper.js";
import { stage } from "./stages.js";
import { commitRepository, filesAt } from "./workspace-commit.js";
import { treeFiles } from "./workspace-files.js";
import { loadWorkspace } from "./workspace-load.js";

/**
 * Open what start-up needs before the engine: the workspace, checked, and the stores. A working tree is read first, so a
 * broken file fails start-up before the database is opened. With a ref the stores open first, because they hold the
 * commit to run. A failure closes whatever this has opened before it is rethrown. `deploy` stores the commit when no
 * commit was stored, which start-up does as its last step. `settings` keeps the settings document, which
 * a settings file the host names starts at version 1, and `stored` is the document start-up runs. `connections` builds
 * the document's connections with the host's environment, once start-up applies them.
 */
export async function openWorkspace(host: ServerHost, choice: HistoryChoice) {
  // Read before anything is opened, so a file that is refused leaves nothing to close.
  const first = await settingsFile(host);
  const opened = await openSource(host, choice);
  const settings = settingsKeeper(opened.stores.lockedKeyValues);
  // Only in memory, where a write cannot fail.
  if (first) await settings.replace(0, first);
  const stored = await stage("The settings could not be read", () => settings.read()).catch(async (error: unknown) => {
    await opened.stores.close().catch(() => undefined);
    throw error;
  });
  return { ...opened, settings, stored, connections: connectionHolder(host.env) };
}

async function openSource(host: ServerHost, choice: HistoryChoice) {
  if (host.save === true && host.ref !== undefined)
    throw new QuasitError(codes.invalid, "--save writes the working tree, and a server that runs a commit has none");
  if (host.ref === undefined) {
    const loaded = loadWorkspace(await treeFiles(host.workspace));
    const stores = await openStores(choice, host.triggers);
    return { loaded, stores, repository: undefined, deploy: () => Promise.resolve() };
  }
  const repository = await commitRepository(host.workspace);
  const stores = await openStores(choice, host.triggers);
  try {
    const { commit, stored } = await deployedCommit(stores.lockedKeyValues, repository, host.ref);
    const loaded = loadWorkspace(await filesAt(repository, commit));
    // Stored only once start-up has passed every check, so a tip that fails it is tried again at the next start.
    const deploy = stored ? () => Promise.resolve() : () => storeDeployed(stores.lockedKeyValues, commit);
    return { loaded, stores, repository, deploy };
  } catch (error) {
    await stores.close().catch(() => undefined);
    throw error;
  }
}
