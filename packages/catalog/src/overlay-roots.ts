import { codes, QuasitError } from "@quasit/core";

import type { Overlay } from "./overlay.js";
import { overlaySource } from "./overlay-source.js";
import type { TaskFile } from "./tasks.js";
import type { Tree, Workspace, WorkspaceCatalog, WorkspaceSnapshot } from "./workspace.js";

/** A snapshot of a workspace under an overlay, with the files each task was loaded from, by its name. */
export interface OverlaidSnapshot extends WorkspaceSnapshot {
  readonly files: ReadonlyMap<string, readonly TaskFile[]>;
}

/** A catalog that can also load its workspace under an overlay, afresh each time and without keeping it. */
export interface OverlayCatalog extends WorkspaceCatalog {
  overlaid(overlay: Overlay): Promise<OverlaidSnapshot>;
}

/** Refuse an overlay that reaches into a mounted namespace, naming its path rather than `mounts.yaml`. */
function refuseMounted(overlay: Overlay, namespaces: readonly string[], label: (path: string) => string) {
  for (const path of overlay.keys()) {
    const namespace = path.split("/")[1] ?? "";
    if (namespaces.includes(namespace))
      throw new QuasitError(
        codes.invalid,
        `${label(path)}: An overlay cannot change the mounted namespace ${namespace}`,
      );
  }
}

/**
 * The tree of tasks/ with the overlay over it, once no path reaches into a mounted namespace: a mount's tasks are read
 * only from the mount.
 */
export function overlayTasks(
  workspace: Workspace,
  overlay: Overlay,
  namespaces: readonly string[],
  markers: readonly string[],
  tree: Tree,
): Tree {
  refuseMounted(overlay, namespaces, path => workspace.label(path));
  // Every path of an overlay lies under tasks/, as `parseOverlay` checks.
  const changes = new Map([...overlay].map(([path, text]) => [path.slice("tasks/".length), text]));
  return { source: overlaySource(tree.source, tree.root, changes, markers), root: tree.root };
}
