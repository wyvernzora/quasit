import { type Overlay, type OverlayCatalog, overlayPath } from "@quasit/catalog";
import type { ToolBinding } from "@quasit/core";

import { taskFormats } from "../server/drivers.js";

/** A binding as `GET /tasks` lists it, with the names of the input properties it pins, sorted, when it pins any. */
export interface ListedBinding {
  readonly alias: string;
  readonly target: string;
  readonly pinned?: readonly string[];
}

/** Why `GET /files` lists no manifest of a task: it is mounted, in a directory named `cases`, or too long a path. */
export type Unlisted = "mounted" | "cases" | "long";

/**
 * A task as `GET /tasks` lists it: `path`, its directory, exactly when `GET /files` lists its manifest, else `unlisted`
 * says why not.
 */
export type ListedTask = {
  readonly name: string;
  readonly driver: string;
  readonly description: string;
  readonly tools: readonly ListedBinding[];
} & ({ readonly path: string; readonly unlisted?: never } | { readonly unlisted: Unlisted; readonly path?: never });

/** The answer of `GET /tasks`. */
export interface WorkspaceTasks {
  /** Sorted by name. */
  readonly tasks: readonly ListedTask[];
  readonly commit?: string;
}

/** A pin's value can be anything its author wrote and the list is read more widely than the files, so only its name. */
function listedBinding({ alias, target, with: pins = {} }: ToolBinding): ListedBinding {
  const pinned = Object.keys(pins).sort();
  return { alias, target, ...(pinned.length > 0 && { pinned }) };
}

/**
 * Where `GET /files` lists a task's files: its directory, when an overlay may name its manifest by the rule the files
 * are listed by, else why not. A mounted task lies in its mount's namespace, which the catalog makes its name begin
 * with; any other lies in its directory below tasks/, whatever its manifest names it, which an overlay cannot name
 * when a directory on the way is named `cases` or the path breaks the bounds on a path.
 */
function placed(name: string, directory: string, mounts: readonly string[]): { path: string } | { unlisted: Unlisted } {
  if (mounts.some(namespace => name.startsWith(namespace + "/"))) {
    return { unlisted: "mounted" };
  }
  if (overlayPath(directory + "/task.yaml", taskFormats)) {
    return { path: directory };
  }
  return { unlisted: directory.split("/").includes("cases") ? "cases" : "long" };
}

/**
 * Every task of the workspace as `overlay` changes it, read afresh as `GET /files` reads its files, with what each
 * binds and where its files are listed. No connection is asked. A workspace that does not load rejects as an overlaid
 * load does.
 */
export async function workspaceTasks(overlaid: OverlayCatalog["overlaid"], overlay: Overlay): Promise<WorkspaceTasks> {
  const { tasks, directories, mounts, commit } = await overlaid(overlay);
  const listed = Array.from(tasks, ([name, { manifest }]): ListedTask => {
    const directory = directories.get(name);
    if (directory === undefined) {
      throw new Error("The catalog placed no directory for the task " + name);
    }
    const { driver, description } = manifest;
    const tools = (manifest.tools ?? []).map(listedBinding);
    return { name, driver, description, ...placed(name, directory, mounts), tools };
  });
  listed.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { tasks: listed, ...(commit !== undefined && { commit }) };
}
