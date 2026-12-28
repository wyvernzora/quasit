import type { GitRepository, TreeEntry } from "../../git/repository.js";
import { decode, type Entry, type Source, type Tree } from "../../task/source.js";

import { listTree } from "./listing.js";

/** Every entry `tree` returned for the tree at `root` of a commit; an empty root is the commit's whole tree. */
export interface ListedTree {
  readonly root: string;
  readonly entries: readonly TreeEntry[];
}

function memorySource(
  lists: ReadonlyMap<string, Entry[]>,
  files: ReadonlyMap<string, Uint8Array | undefined>,
  key: (label: string) => string,
): Source {
  return {
    list(directory) {
      const found = lists.get(key(directory));
      return found ? Promise.resolve(found) : Promise.reject(new Error("No such directory: " + directory));
    },
    read(directory, file) {
      const bytes = files.get([key(directory), file].filter(Boolean).join("/"));
      if (!bytes) {
        return Promise.reject(new Error("Expected a regular file: " + directory + "/" + file));
      }
      return Promise.resolve(decode(bytes, file));
    },
  };
}

/**
 * Hold the tree at `root` of a commit in memory as a source, given every entry `tree` returned for it. Directories
 * are labelled `<commit prefix>:<path>`, so errors name each file as git would address it, and the returned `root` is
 * the label of the top directory.
 */
export async function treeSource(
  repository: GitRepository,
  commit: string,
  { root, entries }: ListedTree,
  markers: readonly string[],
): Promise<Tree> {
  const prefix = commit.slice(0, 12) + ":";
  // An empty root is labelled `.`, which a walk joins as `./<name>`; both read back as paths from the commit's root.
  const key = (label: string) => label.slice(prefix.length).replace(/^\.(?:\/|$)/, "");
  const { lists, wanted } = listTree(entries, { root, prefix, markers });
  const blobs = await repository.read(commit, wanted);
  const files = new Map(wanted.map((path, index) => [path, blobs[index]]));
  return { source: memorySource(lists, files, key), root: prefix + (root || ".") };
}
