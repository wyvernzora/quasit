import { basename, dirname } from "node:path/posix";

import type { GitRepository, TreeEntry } from "../git/repository.js";
import { decode, type Entry, type Source } from "../task/source.js";

function kind(mode: string, root: string, label: string): Entry["kind"] {
  if (mode === "100644" || mode === "100755") return "file";
  if (mode === "040000") return "directory";
  if (mode === "120000") return "link";
  if (mode === "160000") throw new Error("Submodule not allowed under " + (root || ".") + "/: " + label);
  return "other";
}

/** A tree or a submodule entry, either of which a working tree shows as a directory. */
const skippable = ["040000", "160000"];

const isMarker = ({ mode, path }: TreeEntry, markers: readonly string[]) =>
  (mode === "100644" || mode === "100755") && markers.includes(basename(path));

/**
 * Hold the tree at `root` of a commit in memory as a source, given every entry `tree` returned for it; an empty
 * root is the commit's whole tree. Directories are labelled `<commit prefix>:<path>`, so errors name each file as
 * git would address it, and the returned `root` is the label of the top directory.
 */
export async function treeSource(
  repository: GitRepository,
  commit: string,
  markers: readonly string[],
  root: string,
  entries: readonly TreeEntry[],
): Promise<{ source: Source; root: string }> {
  const prefix = commit.slice(0, 12) + ":";
  // An empty root is labelled `.`, which a walk joins as `./<name>`; both read back as paths from the commit's root.
  const key = (label: string) => label.slice(prefix.length).replace(/^\.(?:\/|$)/, "");
  const lists = new Map<string, Entry[]>();
  const list = (path: string) => lists.get(path) ?? lists.set(path, []).get(path) ?? [];
  if (!root) list("");
  // The walk skips a `cases/` beside task files, so neither it, as a directory or a submodule entry, nor anything below
  // it is checked or read here either. A link named `cases` is not skipped, and fails as any link does.
  const holders = new Set(entries.filter(entry => isMarker(entry, markers)).map(({ path }) => dirname(path)));
  const skipped = new Set(
    entries
      .filter(({ mode, path }) => skippable.includes(mode) && basename(path) === "cases" && holders.has(dirname(path)))
      .map(({ path }) => path),
  );
  // An entry and its directories are looked up, so the cost grows with depth and not with the number of skips.
  const within = (path: string) => {
    for (let at = path; at !== "."; at = dirname(at)) if (skipped.has(at)) return true;
    return false;
  };
  const wanted: string[] = [];
  for (const { mode, path } of entries) {
    if (within(path)) continue;
    const inside = !root || path.startsWith(root + "/");
    if (!inside && path !== root) continue;
    const type = kind(mode, root, prefix + path);
    if (type === "directory") list(path);
    if (!inside) {
      if (type === "link") throw new Error("Symlink not allowed: " + prefix + path);
      continue;
    }
    const slash = path.lastIndexOf("/");
    const name = path.slice(slash + 1);
    list(slash < 0 ? "" : path.slice(0, slash)).push({ name, kind: type });
    if (type === "file" && markers.includes(name)) wanted.push(path);
  }
  const blobs = await repository.read(commit, wanted);
  const files = new Map(wanted.map((path, index) => [path, blobs[index]]));
  const source: Source = {
    list(directory) {
      const found = lists.get(key(directory));
      return found ? Promise.resolve(found) : Promise.reject(new Error("No such directory: " + directory));
    },
    read(directory, file) {
      const bytes = files.get([key(directory), file].filter(Boolean).join("/"));
      if (!bytes) return Promise.reject(new Error("Expected a regular file: " + directory + "/" + file));
      return Promise.resolve(decode(bytes, file));
    },
  };
  return { source, root: prefix + (root || ".") };
}
