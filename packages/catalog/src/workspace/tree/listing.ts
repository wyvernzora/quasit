import { basename, dirname } from "node:path/posix";

import type { TreeEntry } from "../../git/repository.js";
import type { Entry } from "../../task/source.js";

/** What labels and selects the entries of one tree. */
export interface TreeContext {
  readonly root: string;
  readonly prefix: string;
  readonly markers: readonly string[];
}

/** The entries of each directory by its path, as they are listed, and the paths of the task files to read. */
export interface TreeListing {
  readonly lists: Map<string, Entry[]>;
  readonly wanted: string[];
}

function entryKind(mode: string, root: string, label: string): Entry["kind"] {
  if (mode === "100644" || mode === "100755") {
    return "file";
  }
  if (mode === "040000") {
    return "directory";
  }
  if (mode === "120000") {
    return "link";
  }
  if (mode === "160000") {
    throw new Error("Submodule not allowed under " + (root || ".") + "/: " + label);
  }
  return "other";
}

/** A tree or a submodule entry, either of which a working tree shows as a directory. */
const skippable = ["040000", "160000"];

const isMarker = ({ mode, path }: TreeEntry, markers: readonly string[]) =>
  (mode === "100644" || mode === "100755") && markers.includes(basename(path));

/** Whether a path lies at or below one of `skipped`. */
function skippedBy(skipped: ReadonlySet<string>) {
  // An entry and its directories are looked up, so the cost grows with depth and not with the number of skips.
  return (path: string) => {
    for (let directory = path; directory !== "."; directory = dirname(directory)) {
      if (skipped.has(directory)) {
        return true;
      }
    }
    return false;
  };
}

function skippedCases(entries: readonly TreeEntry[], markers: readonly string[]) {
  // The walk skips a `cases/` beside task files, so neither it, as a directory or a submodule entry, nor anything below
  // it is checked or read here either. A link named `cases` is not skipped, and fails as any link does.
  const holders = new Set(entries.filter(entry => isMarker(entry, markers)).map(({ path }) => dirname(path)));
  return new Set(
    entries
      .filter(({ mode, path }) => skippable.includes(mode) && basename(path) === "cases" && holders.has(dirname(path)))
      .map(({ path }) => path),
  );
}

function directoryList({ lists }: TreeListing, path: string) {
  return lists.get(path) ?? lists.set(path, []).get(path) ?? [];
}

function listEntry(listing: TreeListing, { mode, path }: TreeEntry, { root, prefix, markers }: TreeContext) {
  const inside = !root || path.startsWith(root + "/");
  if (!inside && path !== root) {
    return;
  }
  const type = entryKind(mode, root, prefix + path);
  if (type === "directory") {
    directoryList(listing, path);
  }
  if (!inside) {
    if (type === "link") {
      throw new Error("Symlink not allowed: " + prefix + path);
    }
    return;
  }
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1);
  directoryList(listing, slash < 0 ? "" : path.slice(0, slash)).push({ name, kind: type });
  if (type === "file" && markers.includes(name)) {
    listing.wanted.push(path);
  }
}

export function listTree(entries: readonly TreeEntry[], context: TreeContext): TreeListing {
  const listing: TreeListing = { lists: new Map<string, Entry[]>(), wanted: [] };
  if (!context.root) {
    directoryList(listing, "");
  }
  const isSkipped = skippedBy(skippedCases(entries, context.markers));
  for (const entry of entries) {
    if (!isSkipped(entry.path)) {
      listEntry(listing, entry, context);
    }
  }
  return listing;
}
