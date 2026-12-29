import type { ListedTask, WorkspaceTasks } from "@quasit/api";
import { type Overlay, type OverlayCatalog, overlayPath } from "@quasit/catalog";
import type { ToolBinding } from "@quasit/core";

import { taskFormats } from "../server/drivers.js";

type Unlisted = NonNullable<ListedTask["unlisted"]>;

/** A pin's value can be anything its author wrote and the list is read more widely than the files, so only its name. */
function listedBinding({ alias, target, with: pins = {} }: ToolBinding): ListedTask["tools"][number] {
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
