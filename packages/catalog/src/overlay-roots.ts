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
 * Put the overlay over each opened root of the workspace, once no path reaches into a mounted namespace: a mount's
 * tasks are read only from the mount. A root the workspace lacks is named as the workspace would name it.
 */
export function overlayRoots(
  workspace: Workspace,
  overlay: Overlay,
  namespaces: readonly string[],
  markers: readonly string[],
  opened: readonly { root: "tasks" | "workflows"; tree: Tree | undefined }[],
) {
  refuseMounted(overlay, namespaces, path => workspace.label(path));
  for (const root of opened) {
    const changes = new Map<string, string | null>();
    for (const [path, text] of overlay)
      if (path.startsWith(root.root + "/")) changes.set(path.slice(root.root.length + 1), text);
    const top = root.tree?.root ?? workspace.directory(root.root);
    root.tree = { source: overlaySource(root.tree?.source, top, changes, markers), root: top };
  }
}
