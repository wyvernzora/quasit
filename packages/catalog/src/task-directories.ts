import type { TaskRevision } from "@quasit/core";

import type { Mount } from "./mounts.js";
import type { LoadedTask, TaskFile } from "./tasks.js";

/** Where a snapshot's tasks are, when its catalog keeps it. */
export interface Placed {
  /** Each task's directory by its name, as a path from the workspace root with `/` separators. */
  readonly directories?: ReadonlyMap<string, string>;
}

/**
 * The loaded workspace, with each task's files and directory by its name. A workspace task lies in no mounted
 * namespace and a mounted task lies in its own, so a task's name says which mount, if any, it was walked from.
 */
export function loaded(tasks: readonly LoadedTask[], workflows: readonly LoadedTask[], mounts: readonly Mount[]) {
  const flows = new Set(workflows.map(({ task }) => task.manifest.name));
  const directory = ({ task: { manifest }, path }: LoadedTask) => {
    const mount = mounts.find(({ namespace }) => manifest.name.startsWith(namespace + "/"));
    return (mount ? mount.path : flows.has(manifest.name) ? "workflows" : "tasks") + "/" + path;
  };
  return {
    tasks: tasks.map(({ task }): TaskRevision => task),
    files: new Map<string, readonly TaskFile[]>(tasks.map(({ task, files }) => [task.manifest.name, files])),
    directories: new Map<string, string>(tasks.map(entry => [entry.task.manifest.name, directory(entry)])),
    mounts: mounts.map(({ namespace }) => namespace),
  };
}
