import { codes, QuasitError, type TaskCatalog, type TaskRevision, type TaskSnapshot } from "@quasit/core";

import { parseMounts } from "./mounts.js";
import type { Overlay } from "./overlay.js";
import { overlayRoots } from "./overlay-roots.js";
import type { Source } from "./source.js";
import { collect, type LoadedTask, message, type Formats, type TaskFile } from "./tasks.js";

/** A snapshot that also names the namespaces `mounts.yaml` mounted, so a host can check them against its own names. */
export interface WorkspaceSnapshot extends TaskSnapshot {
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
  /** How a tree of the workspace names the directory at a path from its root, whether or not it holds one. */
  directory(path: string): string;
  tasks(): Promise<Tree>;
  /** The tree of `workflows/`, or nothing when the workspace has none. */
  workflows(): Promise<Tree | undefined>;
  /** The text of `mounts.yaml`, or nothing when the workspace has none. */
  mounts(): Promise<string | undefined>;
  mount(path: string): Promise<Tree>;
}

async function within<T>(label: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof QuasitError) throw error;
    throw new QuasitError(codes.invalid, label + ": " + message(error));
  }
}

/** One root of the workspace's own tasks, if present, with the directories at its top. */
async function openRoot(workspace: Workspace, root: "tasks" | "workflows") {
  const label = workspace.label(root);
  const tree = await within(label, () => (root === "tasks" ? workspace.tasks() : workspace.workflows()));
  const listed = tree ? await within(label, () => tree.source.list(tree.root)) : [];
  return { root, label, tree, top: listed.filter(({ kind }) => kind === "directory").map(({ name }) => name) };
}

/** The two roots share one namespace, so a name defined under both fails, naming both directories. */
function apart(tasks: readonly LoadedTask[], workflows: readonly LoadedTask[], label: string) {
  const defined = new Map(tasks.map(({ task, directory }) => [task.manifest.name, directory]));
  for (const { task, directory } of workflows) {
    const other = defined.get(task.manifest.name);
    if (other !== undefined)
      throw new QuasitError(
        codes.invalid,
        `${label}: The name ${task.manifest.name} is defined at both ${other} and ${directory}`,
      );
  }
}

/**
 * Load the workspace's own tasks from tasks/ and workflows/, then those of every mount that `mounts.yaml` names,
 * finding tasks by `names`. The files of each task are kept by its name, as the load read them. An overlay changes
 * only the two roots; `mounts.yaml` and the mounts are read from the workspace itself.
 */
export async function loadWorkspace(
  formats: Formats,
  workspace: Workspace,
  names: readonly string[],
  overlay?: Overlay,
) {
  const own = await openRoot(workspace, "tasks");
  const flows = await openRoot(workspace, "workflows");
  const file = workspace.label("mounts.yaml");
  const mounts = await within(file, async () => {
    const source = await workspace.mounts();
    return source === undefined ? [] : parseMounts(source, { tasks: own.top, workflows: flows.top });
  });
  const namespaces = mounts.map(({ namespace }) => namespace);
  if (overlay) overlayRoots(workspace, overlay, namespaces, names, [own, flows]);
  const load = async ({ root, label, tree }: Awaited<ReturnType<typeof openRoot>>): Promise<LoadedTask[]> =>
    tree
      ? within(label, () =>
          collect(formats, tree.source, tree.root, names, undefined, namespaces, root === "workflows"),
        )
      : [];
  const tasks = await load(own);
  const workflows = await load(flows);
  apart(tasks, workflows, flows.label);
  tasks.push(...workflows);
  for (const mount of mounts) {
    const tree = await within(file, () => workspace.mount(mount.path));
    tasks.push(
      ...(await within(workspace.label(mount.path), () => collect(formats, tree.source, tree.root, names, mount))),
    );
  }
  const files = new Map<string, readonly TaskFile[]>(tasks.map(({ task, files }) => [task.manifest.name, files]));
  return { tasks: tasks.map(({ task }): TaskRevision => task), files, mounts: namespaces };
}
