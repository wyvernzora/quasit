import { codes, QuasitError } from "@quasit/core";

import { connectionHolder } from "../connections/holder.js";
import { deployedCommit, storeDeployed } from "../deployment/deployed-commit.js";
import type { ServerHost } from "../server/host.js";
import { secretKeeper } from "../secrets/keeper.js";
import { type HistoryChoice, openStores } from "../server/stores.js";
import { settingsFile } from "../settings/file.js";
import { settingsKeeper } from "../settings/keeper.js";
import { stage } from "../server/stages.js";

import { commitRepository } from "./commit.js";
import { commitWorkspace, treeWorkspace } from "./load.js";

/**
 * Open what start-up needs before the engine: the workspace, checked, and the stores. A working tree is read first, so
 * one that cannot be read fails start-up before the database is opened. With a ref the stores open first, because they
 * hold the commit to run. Files that do not load fail nothing: the workspace then has no tasks and says why. A failure
 * closes whatever this has opened before it is rethrown. `recorded` says whether the commit was stored by an earlier
 * start, and `branch` the full name of the branch a server that publishes moves. `deploy` stores the commit when no
 * commit was stored and its files load, which start-up does as its last step. `settings` keeps the settings document, which
 * a settings file the host names starts at version 1, and `stored` is the document start-up runs. `secrets` keeps the
 * secrets, read here, and `connections` builds the document's connections with them, once start-up applies them.
 */
export async function openWorkspace(host: ServerHost, choice: HistoryChoice) {
  // Read before anything is opened, so a file that is refused leaves nothing to close.
  const first = await settingsFile(host);
  const opened = await openSource(host, choice);
  const settings = settingsKeeper(opened.stores.lockedKeyValues);
  // Only in memory, where a write cannot fail.
  if (first) {
    await settings.replace(0, first);
  }
  const read = async () => {
    const stored = await stage("The settings could not be read", () => settings.read());
    return { stored, secrets: await stage("The secrets could not be read", () => secretKeeper(opened.stores.secrets)) };
  };
  const { stored, secrets } = await read().catch(async (error: unknown) => {
    await opened.stores.close().catch(() => undefined);
    throw error;
  });
  return { ...opened, settings, stored, secrets, connections: connectionHolder(secrets.lookup) };
}

function refuseMismatchedOptions(host: ServerHost) {
  if (host.save === true && host.ref !== undefined) {
    throw new QuasitError(codes.invalid, "--save writes the working tree, and a server that runs a commit has none");
  }
  if (host.publish === true && host.ref === undefined) {
    throw new QuasitError(codes.invalid, "--publish keeps a draft of a deployed commit, and a working tree has none");
  }
}

async function openSource(host: ServerHost, choice: HistoryChoice) {
  refuseMismatchedOptions(host);
  if (host.ref === undefined) {
    const loaded = await treeWorkspace(host.workspace);
    const stores = await openStores(choice, host.triggers);
    return {
      loaded,
      stores,
      repository: undefined,
      recorded: false,
      deploy: () => Promise.resolve(),
      branch: undefined,
    };
  }
  const repository = await commitRepository(host.workspace);
  // Resolved once, before the stores open: a publish moves this branch, and a tag or an object name is no branch. A
  // symbolic ref such as HEAD can point elsewhere later, so start-up and every pull resolve the branch, not the ref.
  const branch = host.publish === true ? await repository.branch(host.ref) : undefined;
  if (host.publish === true && branch === undefined) {
    throw new QuasitError(codes.invalid, `--publish moves a branch, and --ref ${JSON.stringify(host.ref)} names none`);
  }
  const stores = await openStores(choice, host.triggers);
  try {
    const { commit, stored } = await deployedCommit(stores.lockedKeyValues, repository, branch ?? host.ref);
    const loaded = await commitWorkspace(repository, commit, host.workspace);
    // Stored only once start-up has passed every check, so a tip that fails it or does not load is tried again next time.
    const nothingToStore = stored || loaded.snapshot.problem !== undefined;
    const deploy = nothingToStore ? () => Promise.resolve() : () => storeDeployed(stores.lockedKeyValues, commit);
    return { loaded, stores, repository, recorded: stored, deploy, branch };
  } catch (error) {
    await stores.close().catch(() => undefined);
    throw error;
  }
}
