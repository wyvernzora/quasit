import { type OverlayCatalog, overlayPath, parseOverlay } from "@quasit/catalog";
import type { ToolBinding } from "@quasit/core";

import { taskFormats } from "./drivers.js";

/** A binding as `GET /tasks` lists it, with the names of the input properties it pins, sorted, when it pins any. */
export interface ListedBinding {
  readonly alias: string;
  readonly target: string;
  readonly pinned?: readonly string[];
}

/** A task as `GET /tasks` lists it. `path` is its directory when `GET /files` lists its files. */
export interface ListedTask {
  readonly name: string;
  readonly driver: string;
  readonly description: string;
  readonly path?: string;
  readonly tools: readonly ListedBinding[];
}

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
 * Every task of the workspace, read afresh as `GET /files` reads its files, with what each binds. A task has a `path`
 * exactly when an overlay may name its files, by the rule `GET /files` lists them by, so a mounted task has none. No
 * connection is asked. A workspace that does not load rejects as an overlaid load does.
 */
export async function workspaceTasks(overlaid: OverlayCatalog["overlaid"]): Promise<WorkspaceTasks> {
  const { tasks, directories, commit } = await overlaid(parseOverlay({}, taskFormats));
  const listed = Array.from(tasks, ([name, { manifest }]): ListedTask => {
    const directory = directories?.get(name);
    const own = directory !== undefined && overlayPath(directory + "/task.yaml", taskFormats);
    const { driver, description } = manifest;
    const tools = (manifest.tools ?? []).map(listedBinding);
    return { name, driver, description, ...(own && { path: directory }), tools };
  });
  listed.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { tasks: listed, ...(commit !== undefined && { commit }) };
}
