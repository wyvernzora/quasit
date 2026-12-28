import type { OverlayCatalog, WorkspaceSnapshot } from "@quasit/catalog";
import { codes, namespace, QuasitError } from "@quasit/core";

import { reserved } from "../settings/sections/connections.js";

const owner = (name: string) => (reserved.includes(name) ? "the server's own tools" : "a connection");

/**
 * A mounted task binds anything inside its own namespace, so a namespace named like a connection, `kv` or `lease` would
 * hand the bundle every tool of that source. A task named inside such a namespace would share a target name with that
 * source's tools, so a binding to it would reach the task or fail as ambiguous depending on what else the run binds.
 */
function refusal(
  snapshot: Pick<WorkspaceSnapshot, "mounts" | "tasks" | "directories">,
  connections: readonly string[],
) {
  const { mounts, tasks, directories } = snapshot;
  const names = new Set([...reserved, ...connections]);
  const mount = mounts.find(name => names.has(name));
  if (mount !== undefined) {
    return new QuasitError(codes.invalid, `mounts.yaml: The mount name ${mount} is taken by ${owner(mount)}`);
  }
  for (const task of tasks.keys()) {
    const taken = namespace(task);
    const at = directories?.get(task);
    if (taken !== undefined && names.has(taken)) {
      return new QuasitError(
        codes.invalid,
        `${at === undefined ? "" : at + "/task.yaml: "}The task name ${task} is inside the namespace of ${owner(taken)}`,
      );
    }
  }
  return undefined;
}

/** Refuse a mount or task name taken by the server's own tools or by one of the working `connections`. */
export function checkNames(snapshot: Pick<WorkspaceSnapshot, "mounts" | "tasks">, connections: readonly string[]) {
  const error = refusal(snapshot, connections);
  if (error !== undefined) {
    throw error;
  }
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
 * The catalog with the same check on every snapshot, an overlaid one included, against the connections that work at
 * that moment, because the tasks and `mounts.yaml` are read again for every run. A refusal fails only that run or
 * request, like a catalog that cannot be read. `commit` is the one `catalog` reads, which an overlaid load that is
 * refused names.
 */
export function checkedCatalog(
  catalog: OverlayCatalog,
  connections: () => readonly string[],
  commit?: string,
): OverlayCatalog {
  const checked = <T extends WorkspaceSnapshot>(snapshot: T) => {
    const error = refusal(snapshot, connections());
    if (error !== undefined) {
      throw error;
    }
    return snapshot;
  };
  return {
    snapshot: async () => checked(await catalog.snapshot()),
    overlaid: async (overlay, options) => {
      try {
        return checked(await catalog.overlaid(overlay, options));
      } catch (error) {
        throw error instanceof QuasitError && error.code === codes.invalid ? new OverlaidRefusal(error, commit) : error;
      }
    },
  };
}
