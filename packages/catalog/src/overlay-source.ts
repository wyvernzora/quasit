import { join } from "node:path";

import { child, goneUnder, type Changes } from "./overlay-gone.js";
import type { Entry, Source } from "./source.js";

const empty: Source = {
  list: () => Promise.resolve([]),
  read: (directory, file) => Promise.reject(new Error("Expected a regular file: " + join(directory, file))),
};

const below = (path: string, parent: string) => !parent || path.startsWith(parent + "/");

/**
 * The source of one root, labelled `root`, as the base would read with `changes` written to it, or a root the base
 * lacks when there is no base. Only regular files change: a deletion removes one and a text replaces or adds one,
 * with the directories on the way, while any other entry of that name is left for the walk to refuse. A directory
 * of the base leaves the listing when `goneUnder` says it is gone, and a task's `cases/` also goes when its files do
 * and the directory stays as the namespace of tasks below it. The base is only ever read, each directory once.
 */
export function overlaySource(base: Source | undefined, root: string, changes: Changes, markers: readonly string[]) {
  const source = base ?? empty;
  // Directories the changes create, which the base cannot list.
  const created = new Set<string>();
  const listings = new Map<string, Promise<Entry[]>>();
  const relative = (directory: string) => (directory === root ? "" : directory.slice(root.length + 1));
  function listBase(path: string, directory: string) {
    if (created.has(path)) return Promise.resolve([]);
    const listing = listings.get(path) ?? source.list(directory);
    listings.set(path, listing);
    return listing;
  }
  const gone = goneUnder(changes, markers, listBase);

  async function list(directory: string) {
    const path = relative(directory);
    const listed = await listBase(path, directory);
    const entries = new Map(listed.map(entry => [entry.name, entry]));
    for (const [at, text] of changes) {
      if (!below(at, path)) continue;
      const rest = at.slice(path ? path.length + 1 : 0);
      const slash = rest.indexOf("/");
      const name = slash < 0 ? rest : rest.slice(0, slash);
      const found = entries.get(name);
      if (slash < 0) {
        if (found && found.kind !== "file") continue;
        if (text === null) entries.delete(name);
        else entries.set(name, { name, kind: "file" });
      } else if (text === null) continue;
      else if (!found) {
        entries.set(name, { name, kind: "directory" });
        created.add(child(path, name));
      } else if (found.kind !== "directory" && found.kind !== "link")
        // A link is left for the walk, which refuses it as it would on disk.
        throw new Error("Expected a directory: " + join(directory, name));
    }
    const held = listed.some(({ name }) => markers.includes(name));
    const holds = [...entries.keys()].some(name => markers.includes(name));
    for (const { name, kind } of [...entries.values()]) {
      if (kind !== "directory" || created.has(child(path, name))) continue;
      if ((held && !holds && name === "cases") || (await gone(child(path, name), join(directory, name))))
        entries.delete(name);
    }
    return [...entries.values()];
  }

  return {
    list,
    read(directory, file) {
      const text = changes.get(child(relative(directory), file));
      return typeof text === "string" ? Promise.resolve(text) : source.read(directory, file);
    },
  } satisfies Source;
}
