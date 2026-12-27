import { join } from "node:path";

import { codes, QuasitError } from "@quasit/core";

import type { Overlay } from "./overlay.js";
import { caseDirectory } from "./overlay-path.js";
import { overlaySource } from "./overlay-source.js";
import type { Entry, Source } from "./source.js";
import type { LoadedTask, TaskFile } from "./tasks.js";
import type { Tree, Workspace, WorkspaceCatalog, WorkspaceSnapshot } from "./workspace.js";
import type { OverlaidOptions } from "./workspace-cases.js";

/** A snapshot of a workspace under an overlay, with the files each task was loaded from, by its name. */
export interface OverlaidSnapshot extends WorkspaceSnapshot {
  readonly files: ReadonlyMap<string, readonly TaskFile[]>;
  /** Each task's directory, which every catalog that loads under an overlay knows. */
  readonly directories: ReadonlyMap<string, string>;
  /** With `OverlaidOptions.cases`, the text of each case file of the workspace's own tasks, by its path, sorted. */
  readonly cases?: ReadonlyMap<string, string>;
}

/** A catalog that can also load its workspace under an overlay, afresh each time and without keeping it. */
export interface OverlayCatalog extends WorkspaceCatalog {
  overlaid(overlay: Overlay, options?: OverlaidOptions): Promise<OverlaidSnapshot>;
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
  // Every path of an overlay lies under tasks/, as `parseOverlay` checks. The walk skips a task's `cases/`, so the
  // load never sees a case and loads the tasks exactly as without them.
  const changes = new Map(
    [...overlay].flatMap(([path, text]) =>
      caseDirectory(path) === undefined ? [[path.slice("tasks/".length), text] as const] : [],
    ),
  );
  return { source: overlaySource(tree.source, tree.root, changes, markers), root: tree.root };
}

/** A source that lists each directory at most once, however often it is asked. */
export function listedOnce(source: Source): Source {
  const listings = new Map<string, Promise<Entry[]>>();
  return {
    list(directory) {
      const listing = listings.get(directory) ?? source.list(directory);
      listings.set(directory, listing);
      return listing;
    },
    read: (directory, file) => source.read(directory, file),
  };
}

/** Whether the base's directory `directory`, a path from the workspace root, holds a task file, as a task's does. */
async function heldTask(base: Tree, directory: string, markers: readonly string[]) {
  const listed = await base.source.list(join(base.root, directory.slice("tasks/".length))).catch(() => []);
  return listed.some(({ name, kind }) => kind === "file" && markers.includes(name));
}

/**
 * Refuse a case path of the overlay beside no task, naming its path by `label` as a load names a file. A written case
 * must lie beside one of `tasks`, the workspace's own as loaded under the overlay: the walk would take its `cases/` for
 * a namespace, where a file is ignored, or for a task without a manifest. A deletion removes a file of the base, the
 * tree below tasks/ without the overlay, which is a case exactly when its directory holds a task there, so that a task
 * can go with its cases; any other path is no case of a task, such as a file of a task in a directory named `cases`,
 * which an overlay cannot reach, even when the overlay writes a task beside it.
 */
export async function refuseStrayCases(
  overlay: Overlay,
  tasks: readonly LoadedTask[],
  base: Tree,
  markers: readonly string[],
  label: (path: string) => string,
) {
  const directories = new Set(tasks.map(({ path }) => "tasks/" + path));
  for (const [path, text] of overlay) {
    const directory = caseDirectory(path);
    if (directory === undefined) continue;
    if (text === null ? await heldTask(base, directory, markers) : directories.has(directory)) continue;
    throw new QuasitError(
      codes.invalid,
      `${label(path)}: A case must lie beside a task's files, and ${directory}/ holds no task ` +
        (text === null ? "without the overlay" : "under the overlay"),
    );
  }
}
