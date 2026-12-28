import type { GitRepository } from "@quasit/catalog";
import { codes, type KeyValueStore, QuasitError } from "@quasit/core";

import { stage } from "../server/stages.js";

/**
 * Where a server that runs a commit keeps the commit it runs, in its key-value store, which it reads and writes only
 * through the stores' `lockedKeyValues`. The key-value tools refuse every namespace outside `^[a-z0-9][a-z0-9-]{0,63}$`,
 * so the `/` keeps this entry out of reach of every task.
 */
export const deployment = { namespace: "quasit/deployment", key: "commit" } as const;

/**
 * The commit the server runs: the one stored, even when the ref has moved since, or without one the commit `ref` names
 * now. A stored commit the repository does not hold is refused, because running anything else would deploy a commit
 * nobody asked for.
 */
export async function deployedCommit(store: KeyValueStore, repository: GitRepository, ref: string) {
  const entry = await stage("The deployed commit could not be read", () =>
    store.get(deployment.namespace, deployment.key),
  );
  if (!entry) {
    return { commit: await stage("The ref could not be resolved", () => repository.resolve(ref)), stored: false };
  }
  const { value } = entry;
  if (typeof value !== "string") {
    throw new QuasitError(codes.invalid, `The deployed commit in ${deployment.namespace} is not an object name`);
  }
  const resolved = await repository.resolve(value).catch(() => undefined);
  if (resolved !== value) {
    throw new QuasitError(codes.invalid, `The deployed commit ${value.slice(0, 12)} is not a commit in the repository`);
  }
  return { commit: value, stored: true };
}

/** Store `commit` as the one the server runs. */
export function storeDeployed(store: KeyValueStore, commit: string) {
  return stage("The deployed commit could not be stored", () =>
    store.set(deployment.namespace, deployment.key, commit),
  );
}
