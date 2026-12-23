import { type OverlayCatalog, overlayPath, parseOverlay } from "@quasit/catalog";

import { taskFormats } from "./drivers.js";

/** The answer of `GET /files` without its flags. */
export interface WorkspaceTree {
  /** Each task file by the path an overlay names it with, sorted by path. */
  readonly files: Readonly<Record<string, string>>;
  readonly commit?: string;
}

/**
 * Every task file of the workspace that an overlay may name, read afresh with the checks every load gets: exactly the
 * files an overlay may replace, by the catalog's own rule for an overlay's paths. A mounted task lies under its mount's
 * path and a task in a namespace named `cases` under a directory an overlay cannot reach, so their files are left out.
 * A workspace that does not load rejects as an overlaid load does.
 */
export async function workspaceTree(overlaid: OverlayCatalog["overlaid"]): Promise<WorkspaceTree> {
  const { files, directories, commit } = await overlaid(parseOverlay({}, taskFormats));
  const found: [string, string][] = [];
  for (const [task, taskFiles] of files) {
    const directory = directories?.get(task);
    if (directory === undefined) continue;
    for (const { name, text } of taskFiles)
      if (overlayPath(directory + "/" + name, taskFormats)) found.push([directory + "/" + name, text]);
  }
  found.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { files: Object.fromEntries(found), ...(commit !== undefined && { commit }) };
}
