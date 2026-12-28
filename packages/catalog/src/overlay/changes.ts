import { join } from "node:path";

import type { Entry } from "../task/source.js";

import { childPath, type Changes } from "./gone.js";

const isBelow = (path: string, parent: string) => !parent || path.startsWith(parent + "/");

/** A directory of the overlaid tree: its path below the root and its label. */
export interface ListedDirectory {
  readonly path: string;
  readonly directory: string;
}

function applyFileChange(entries: Map<string, Entry>, name: string, text: string | null) {
  const found = entries.get(name);
  if (found && found.kind !== "file") {
    return;
  }
  if (text === null) {
    entries.delete(name);
  } else {
    entries.set(name, { name, kind: "file" });
  }
}

function applyDirectoryChange(
  entries: Map<string, Entry>,
  name: string,
  listed: ListedDirectory,
  created: Set<string>,
) {
  const found = entries.get(name);
  if (!found) {
    entries.set(name, { name, kind: "directory" });
    created.add(childPath(listed.path, name));
  } else if (found.kind !== "directory" && found.kind !== "link") {
    // A link is left for the walk, which refuses it as it would on disk.
    throw new Error("Expected a directory: " + join(listed.directory, name));
  }
}

export function applyChanges(
  entries: Map<string, Entry>,
  changes: Changes,
  listed: ListedDirectory,
  created: Set<string>,
) {
  for (const [changed, text] of changes) {
    if (!isBelow(changed, listed.path)) {
      continue;
    }
    const rest = changed.slice(listed.path ? listed.path.length + 1 : 0);
    const slash = rest.indexOf("/");
    if (slash < 0) {
      applyFileChange(entries, rest, text);
    } else if (text !== null) {
      applyDirectoryChange(entries, rest.slice(0, slash), listed, created);
    }
  }
}
