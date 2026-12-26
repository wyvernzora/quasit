import { codes, QuasitError } from "@quasit/core";

import { deployedCommit, storeDeployed } from "./deployment.js";
import type { ServerHost } from "./server-host.js";
import { type HistoryChoice, openStores } from "./server-stores.js";
import { settingsKeeper } from "./settings-keeper.js";
import { commitRepository, filesAt } from "./workspace-commit.js";
import { treeFiles } from "./workspace-files.js";
import { loadWorkspace } from "./workspace-load.js";

/**
 * Open what start-up needs before the engine: the workspace, checked, and the stores. A working tree is read first, so a
 * broken file fails start-up before the database is opened. With a ref the stores open first, because they hold the
 * commit to run. A failure closes whatever this has opened before it is rethrown. `deploy` stores the commit when no
 * commit was stored, which start-up does as its last step. `settings` keeps the settings document.
 */
export async function openWorkspace(host: ServerHost, choice: HistoryChoice) {
  const opened = await openSource(host, choice);
  return { ...opened, settings: settingsKeeper(opened.stores.lockedKeyValues) };
}

async function openSource(host: ServerHost, choice: HistoryChoice) {
  if (host.save === true && host.ref !== undefined)
    throw new QuasitError(codes.invalid, "--save writes the working tree, and a server that runs a commit has none");
  if (host.ref === undefined) {
    const loaded = await loadWorkspace(await treeFiles(host.workspace), host.env);
    const stores = await openStores(choice, host.triggers).catch(async (error: unknown) => {
      await loaded.connections.close();
      throw error;
    });
    return { loaded, stores, repository: undefined, deploy: () => Promise.resolve() };
  }
  const repository = await commitRepository(host.workspace);
  const stores = await openStores(choice, host.triggers);
  try {
    const { commit, stored } = await deployedCommit(stores.lockedKeyValues, repository, host.ref);
    const loaded = await loadWorkspace(await filesAt(repository, commit), host.env);
    // Stored only once start-up has passed every check, so a tip that fails it is tried again at the next start.
    const deploy = stored ? () => Promise.resolve() : () => storeDeployed(stores.lockedKeyValues, commit);
    return { loaded, stores, repository, deploy };
  } catch (error) {
    await stores.close().catch(() => undefined);
    throw error;
  }
}
