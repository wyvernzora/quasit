import { join } from "node:path";

import type { Entry, Source } from "../task/source.js";

import { applyChanges } from "./changes.js";
import { childPath, goneUnder, type Changes } from "./gone.js";

/** Each base directory's listing, read at most once, and none for a directory the changes create. */
function baseLister(source: Source, created: ReadonlySet<string>) {
  const listings = new Map<string, Promise<Entry[]>>();
  return (path: string, directory: string): Promise<Entry[]> => {
    if (created.has(path)) {
      return Promise.resolve([]);
    }
    const listing = listings.get(path) ?? source.list(directory);
    listings.set(path, listing);
    return listing;
  };
}

/**
 * The source of tasks/, labelled `root`, as the base would read with `changes` written to it. Only regular files change: a deletion removes one and a text replaces or adds one,
 * with the directories on the way, while any other entry of that name is left for the walk to refuse. A directory
 * of the base leaves the listing when `goneUnder` says it is gone, and a task's `cases/` also goes when its files do
 * and the directory stays as the namespace of tasks below it. The base is only ever read, each directory once.
 */
export function overlaySource(source: Source, root: string, changes: Changes, markers: readonly string[]) {
  // Directories the changes create, which the base cannot list.
  const created = new Set<string>();
  const relative = (directory: string) => (directory === root ? "" : directory.slice(root.length + 1));
  const listBase = baseLister(source, created);
  const gone = goneUnder(changes, markers, listBase);

  async function list(directory: string) {
    const path = relative(directory);
    const listed = await listBase(path, directory);
    const entries = new Map(listed.map(entry => [entry.name, entry]));
    applyChanges(entries, changes, { path, directory }, created);
    const baseHoldsTask = listed.some(({ name }) => markers.includes(name));
    const holdsTask = [...entries.keys()].some(name => markers.includes(name));
    for (const { name, kind } of [...entries.values()]) {
      if (kind !== "directory" || created.has(childPath(path, name))) {
        continue;
      }
      if (
        (baseHoldsTask && !holdsTask && name === "cases") ||
        (await gone(childPath(path, name), join(directory, name)))
      ) {
        entries.delete(name);
      }
    }
    return [...entries.values()];
  }

  return {
    list,
    read(directory, file) {
      const text = changes.get(childPath(relative(directory), file));
      return typeof text === "string" ? Promise.resolve(text) : source.read(directory, file);
    },
  } satisfies Source;
}
