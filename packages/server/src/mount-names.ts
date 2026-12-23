import type { OverlayCatalog, WorkspaceSnapshot } from "@quasit/catalog";
import type { Connections } from "@quasit/connections";
import { codes, namespace, QuasitError } from "@quasit/core";

import { reserved } from "./workspace-connections.js";

const owner = (name: string) => (reserved.includes(name) ? "the server's own tools" : "a connection");

/**
 * A mounted task binds anything inside its own namespace, so a namespace named like a connection, `kv` or `lease` would
 * hand the bundle every tool of that source. A task named inside such a namespace would share a target name with that
 * source's tools, so a binding to it would reach the task or fail as ambiguous depending on what else the run binds.
 */
function refusal(snapshot: Pick<WorkspaceSnapshot, "mounts" | "tasks" | "directories">, connections: Connections) {
  const { mounts, tasks, directories } = snapshot;
  const names = new Set([...reserved, ...connections.sources.map(({ name }) => name)]);
  const mount = mounts.find(name => names.has(name));
  if (mount !== undefined)
    return new QuasitError(codes.invalid, `mounts.yaml: The mount name ${mount} is taken by ${owner(mount)}`);
  for (const task of tasks.keys()) {
    const taken = namespace(task);
    const at = directories?.get(task);
    if (taken !== undefined && names.has(taken))
      return new QuasitError(
        codes.invalid,
        `${at === undefined ? "" : at + "/task.yaml: "}The task name ${task} is inside the namespace of ${owner(taken)}`,
      );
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

/** A workspace refused under an overlay, naming the commit it was read at, if any. */
export class OverlaidRefusal extends QuasitError {
  constructor(
    error: QuasitError,
    readonly commit: string | undefined,
  ) {
    super(error.code, error.message, { cause: error });
  }
}

/**
 * The catalog with the same check on every snapshot, an overlaid one included, because the tasks and `mounts.yaml` are
 * read again for every run. A refusal fails only that run or request, like a catalog that cannot be read, and leaves
 * the connections open. `commit` is the one `catalog` reads, which an overlaid load that is refused names.
 */
export function checkedCatalog(catalog: OverlayCatalog, connections: Connections, commit?: string): OverlayCatalog {
  const checked = <T extends WorkspaceSnapshot>(snapshot: T) => {
    const error = refusal(snapshot, connections);
    if (error !== undefined) throw error;
    return snapshot;
  };
  return {
    snapshot: async () => checked(await catalog.snapshot()),
    overlaid: async overlay => {
      try {
        return checked(await catalog.overlaid(overlay));
      } catch (error) {
        throw error instanceof QuasitError && error.code === codes.invalid ? new OverlaidRefusal(error, commit) : error;
      }
    },
  };
}
