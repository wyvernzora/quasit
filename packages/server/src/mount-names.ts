import type { WorkspaceCatalog, WorkspaceSnapshot } from "@quasit/catalog";
import type { Connections } from "@quasit/connections";
import { codes, namespace, QuasitError } from "@quasit/core";

import { reserved } from "./workspace-connections.js";

const owner = (name: string) => (reserved.includes(name) ? "the server's own tools" : "a connection");

/**
 * A mounted task binds anything inside its own namespace, so a namespace named like a connection, `kv` or `lease` would
 * hand the bundle every tool of that source. A task named inside such a namespace would share a target name with that
 * source's tools, so a binding to it would reach the task or fail as ambiguous depending on what else the run binds.
 */
function refusal({ mounts, tasks }: Pick<WorkspaceSnapshot, "mounts" | "tasks">, connections: Connections) {
  const names = new Set([...reserved, ...connections.sources.map(({ name }) => name)]);
  const mount = mounts.find(name => names.has(name));
  if (mount !== undefined)
    return new QuasitError(codes.invalid, `mounts.yaml: The mount name ${mount} is taken by ${owner(mount)}`);
  for (const task of tasks.keys()) {
    const taken = namespace(task);
    if (taken !== undefined && names.has(taken))
      return new QuasitError(codes.invalid, `The task name ${task} is inside the namespace of ${owner(taken)}`);
  }
  return undefined;
}

/** Refuse start-up over a taken mount or task name, closing the connections before the refusal is thrown. */
export async function checkNames(snapshot: Pick<WorkspaceSnapshot, "mounts" | "tasks">, connections: Connections) {
  const error = refusal(snapshot, connections);
  if (error === undefined) return;
  await connections.close();
  throw error;
}

/**
 * The catalog with the same check on every snapshot, because the tasks and `mounts.yaml` are read again for every run. A
 * refusal fails only that run or request, like a catalog that cannot be read, and leaves the connections open.
 */
export function checkedCatalog(catalog: WorkspaceCatalog, connections: Connections): WorkspaceCatalog {
  return {
    async snapshot() {
      const snapshot = await catalog.snapshot();
      const error = refusal(snapshot, connections);
      if (error !== undefined) throw error;
      return snapshot;
    },
  };
}
