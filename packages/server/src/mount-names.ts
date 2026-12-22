import type { WorkspaceCatalog } from "@quasit/catalog";
import type { Connections } from "@quasit/connections";
import { codes, QuasitError } from "@quasit/core";

import { reserved } from "./workspace-connections.js";

/**
 * A mounted task binds anything inside its own namespace, so a namespace named like a connection, `kv` or `lease` would
 * hand the bundle every tool of that source.
 */
function refusal(mounts: readonly string[], connections: Connections) {
  const names = new Set(connections.sources.map(({ name }) => name));
  const taken = mounts.find(name => reserved.includes(name) || names.has(name));
  if (taken === undefined) return undefined;
  const owner = reserved.includes(taken) ? "the server's own tools" : "a connection";
  return new QuasitError(codes.invalid, `mounts.yaml: The mount name ${taken} is taken by ${owner}`);
}

/** Refuse start-up over a taken mount name, closing the connections before the refusal is thrown. */
export async function checkMounts(mounts: readonly string[], connections: Connections) {
  const error = refusal(mounts, connections);
  if (error === undefined) return;
  await connections.close();
  throw error;
}

/**
 * The catalog with the same check on every snapshot, because `mounts.yaml` is read again for every run. A refusal fails
 * only that run or request, like a catalog that cannot be read, and leaves the connections open.
 */
export function checkedCatalog(catalog: WorkspaceCatalog, connections: Connections): WorkspaceCatalog {
  return {
    async snapshot() {
      const snapshot = await catalog.snapshot();
      const error = refusal(snapshot.mounts, connections);
      if (error !== undefined) throw error;
      return snapshot;
    },
  };
}
