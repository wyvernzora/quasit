import { codes, QuasitError, type TaskCatalog, type TaskSnapshot } from "@quasit/core";

import type { Overlay } from "../overlay/parse.js";
import { overlayTasks, refuseStrayCases } from "../overlay/roots.js";
import { collect, errorMessage, type LoadedTask, type LoadFormats, type UnloadedDirectory } from "../task/load.js";
import { listedOnce, type Tree } from "../task/source.js";
import { overlaidCases, type OverlaidOptions } from "../case/overlaid.js";

import { loadedWorkspace, type Placed } from "./placed.js";
import { type Mount, parseMounts } from "./mounts.js";

/** A snapshot that also names the namespaces `mounts.yaml` mounted, so a host can check them against its own names. */
export interface WorkspaceSnapshot extends TaskSnapshot, Placed {
  readonly mounts: readonly string[];
}

export interface WorkspaceCatalog extends TaskCatalog {
  snapshot(): Promise<WorkspaceSnapshot>;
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

/** An overlay to load under, and what that load reads beyond the tasks. */
export interface OverlaidLoad {
  readonly overlay?: Overlay | undefined;
  readonly options?: OverlaidOptions | undefined;
}

async function labelErrors<T>(label: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof QuasitError) {
      throw error;
    }
    throw new QuasitError(codes.invalid, label + ": " + errorMessage(error));
  }
}

async function mountedTasks(load: LoadFormats, workspace: Workspace, mounts: readonly Mount[]) {
  const tasks: LoadedTask[] = [];
  for (const mount of mounts) {
    const tree = await labelErrors(workspace.label("mounts.yaml"), () => workspace.mount(mount.path));
    tasks.push(...(await labelErrors(workspace.label(mount.path), () => collect(load, tree, { mount }))));
  }
  return tasks;
}

/** The directories a walk of tasks/ found no loadable task in, by their paths from the workspace root, sorted. */
function byRootPath(unloaded: readonly UnloadedDirectory[]) {
  return unloaded
    .map(({ path, message }): UnloadedDirectory => ({ path: "tasks/" + path, message }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

/**
 * Load the workspace's own tasks from tasks/, then those of every mount that `mounts.yaml` names, finding tasks by
 * the markers of `load`. The files of each task are kept by its name, as the load read them, and with `options.cases`
 * the case files of the workspace's own tasks. With `options.unloaded` one of its own directories whose task does not
 * load is named beside the tasks instead of refusing them all, and takes part in no check on them. An overlay changes
 * only tasks/; `mounts.yaml` and the mounts are read from the workspace itself.
 */
export async function loadWorkspace(
  load: LoadFormats,
  workspace: Workspace,
  { overlay, options = {} }: OverlaidLoad = {},
) {
  const label = workspace.label("tasks");
  const read = await labelErrors(label, () => workspace.tasks());
  // The base, each directory listed once however often the load, the overlay's walk or the check of its deleted
  // cases asks for it.
  const base = { source: listedOnce(read.source), root: read.root };
  let tree: Tree = base;
  const listed = await labelErrors(label, () => tree.source.list(tree.root));
  const top = listed.filter(({ kind }) => kind === "directory").map(({ name }) => name);
  const file = workspace.label("mounts.yaml");
  const mounts = await labelErrors(file, async () => {
    const source = await workspace.mounts();
    return source === undefined ? [] : parseMounts(source, top);
  });
  const namespaces = mounts.map(({ namespace }) => namespace);
  const applied = overlay && { overlay, markers: load.markers, label: (path: string) => workspace.label(path) };
  if (applied) {
    tree = overlayTasks(applied, namespaces, base);
  }
  const unloaded: UnloadedDirectory[] = [];
  const tasks = await labelErrors(label, () =>
    collect(load, tree, { mounted: namespaces }, options.unloaded ? unloaded : undefined),
  );
  // Only the workspace's own tasks have cases an overlay can reach.
  const directories = tasks.map(({ path }) => path);
  if (applied) {
    // A case beside a broken task is no stray one: its directory already says what is wrong.
    await refuseStrayCases(applied, [...directories, ...unloaded.map(({ path }) => path)], base);
  }
  tasks.push(...(await mountedTasks(load, workspace, mounts)));
  const cases = options.cases
    ? await labelErrors(label, () => overlaidCases(workspace, directories, overlay))
    : undefined;
  return {
    ...loadedWorkspace(tasks, mounts),
    ...(cases && { cases }),
    ...(options.unloaded && { unloaded: byRootPath(unloaded) }),
  };
}
