import { codes, QuasitError, type TaskCatalog, type TaskSnapshot } from "@quasit/core";

import type { Overlay } from "../overlay/parse.js";
import { listedOnce, overlayTasks, refuseStrayCases } from "../overlay/roots.js";
import type { Source } from "../task/source.js";
import { collect, message, type Formats } from "../task/load.js";
import { overlaidCases, type OverlaidOptions } from "../case/overlaid.js";

import { loaded, type Placed } from "./placed.js";
import { parseMounts } from "./mounts.js";

/** A snapshot that also names the namespaces `mounts.yaml` mounted, so a host can check them against its own names. */
export interface WorkspaceSnapshot extends TaskSnapshot, Placed {
  readonly mounts: readonly string[];
}

export interface WorkspaceCatalog extends TaskCatalog {
  snapshot(): Promise<WorkspaceSnapshot>;
}

/** A directory of tasks: the source that reads it and the label of its top directory there. */
export interface Tree {
  source: Source;
  root: string;
}

/** What loading needs of a workspace, whether it is a working tree or a commit. */
export interface Workspace {
  /** How errors name a path from the workspace root. */
  label(path: string): string;
  tasks(): Promise<Tree>;
  /** The text of `mounts.yaml`, or nothing when the workspace has none. */
  mounts(): Promise<string | undefined>;
  mount(path: string): Promise<Tree>;
  /**
   * The text of each case file, a regular file named by the case name rule directly in `cases/`, of the task
   * directories at `directories` below tasks/, by its path from the workspace root.
   */
  cases(directories: readonly string[]): Promise<Map<string, string>>;
}

async function within<T>(label: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof QuasitError) throw error;
    throw new QuasitError(codes.invalid, label + ": " + message(error));
  }
}

/**
 * Load the workspace's own tasks from tasks/, then those of every mount that `mounts.yaml` names, finding tasks by
 * `names`. The files of each task are kept by its name, as the load read them, and with `options.cases` the case files
 * of the workspace's own tasks. An overlay changes only tasks/; `mounts.yaml` and the mounts are read from the
 * workspace itself.
 */
export async function loadWorkspace(
  formats: Formats,
  workspace: Workspace,
  names: readonly string[],
  overlay?: Overlay,
  options: OverlaidOptions = {},
) {
  const label = workspace.label("tasks");
  const read = await within(label, () => workspace.tasks());
  // The base, each directory listed once however often the load, the overlay's walk or the check of its deleted
  // cases asks for it.
  const base = { source: listedOnce(read.source), root: read.root };
  let tree: Tree = base;
  const listed = await within(label, () => tree.source.list(tree.root));
  const top = listed.filter(({ kind }) => kind === "directory").map(({ name }) => name);
  const file = workspace.label("mounts.yaml");
  const mounts = await within(file, async () => {
    const source = await workspace.mounts();
    return source === undefined ? [] : parseMounts(source, top);
  });
  const namespaces = mounts.map(({ namespace }) => namespace);
  if (overlay) tree = overlayTasks(workspace, overlay, namespaces, names, base);
  const tasks = await within(label, () => collect(formats, tree.source, tree.root, names, undefined, namespaces));
  if (overlay) await refuseStrayCases(overlay, tasks, base, names, path => workspace.label(path));
  // Only the workspace's own tasks have cases an overlay can reach.
  const directories = tasks.map(({ path }) => path);
  for (const mount of mounts) {
    const mounted = await within(file, () => workspace.mount(mount.path));
    tasks.push(
      ...(await within(workspace.label(mount.path), () =>
        collect(formats, mounted.source, mounted.root, names, mount),
      )),
    );
  }
  const cases = options.cases ? await within(label, () => overlaidCases(workspace, directories, overlay)) : undefined;
  return { ...loaded(tasks, mounts), ...(cases && { cases }) };
}
