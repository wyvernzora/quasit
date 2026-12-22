import { codes, QuasitError, type TaskCatalog, type TaskRevision, type TaskSnapshot } from "@quasit/core";

import { parseMounts } from "./mounts.js";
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
  tasks(): Promise<Tree>;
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

/**
 * Load the workspace's own tasks, then those of every mount that `mounts.yaml` names, finding tasks by `names`. The
 * files of each task are kept by its name, as the load read them.
 */
export async function loadWorkspace(formats: Formats, workspace: Workspace, names: readonly string[]) {
  const tasksLabel = workspace.label("tasks");
  const own = await within(tasksLabel, () => workspace.tasks());
  const listed = await within(tasksLabel, () => own.source.list(own.root));
  const top = listed.filter(({ kind }) => kind === "directory").map(({ name }) => name);
  const file = workspace.label("mounts.yaml");
  const mounts = await within(file, async () => {
    const source = await workspace.mounts();
    return source === undefined ? [] : parseMounts(source, top);
  });
  const namespaces = mounts.map(({ namespace }) => namespace);
  const tasks: LoadedTask[] = await within(tasksLabel, () =>
    collect(formats, own.source, own.root, names, undefined, namespaces),
  );
  for (const mount of mounts) {
    const tree = await within(file, () => workspace.mount(mount.path));
    tasks.push(
      ...(await within(workspace.label(mount.path), () => collect(formats, tree.source, tree.root, names, mount))),
    );
  }
  const files = new Map<string, readonly TaskFile[]>(tasks.map(({ task, files }) => [task.manifest.name, files]));
  return { tasks: tasks.map(({ task }): TaskRevision => task), files, mounts: namespaces };
}
