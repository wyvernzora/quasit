import { join } from "node:path";

import { taskName } from "../manifest/fields.js";

export interface Entry {
  name: string;
  kind: "file" | "directory" | "link" | "other";
}

/**
 * The read-only view a walk needs of wherever the tasks live: a working tree or a commit.
 * Directories are the labels errors print, so each source chooses how a path reads.
 */
export interface Source {
  list(directory: string): Promise<Entry[]>;
  read(directory: string, file: string): Promise<string>;
}

/** A directory of tasks: the source that reads it and the label of its top directory there. */
export interface Tree {
  source: Source;
  root: string;
}

export interface Directory {
  directory: string;
  name: string;
  files: Set<string>;
}

/** The task files of a directory's listing and the names of its directories, refusing a link or a strange file. */
function taskEntries(entries: Entry[], directory: string, markers: readonly string[]) {
  const children: string[] = [];
  const files = new Set<string>();
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.kind === "link") {
      throw new Error("Symlink not allowed: " + path);
    }
    if (markers.includes(entry.name)) {
      if (entry.kind !== "file") {
        throw new Error("Expected a regular file: " + path);
      }
      files.add(entry.name);
    } else if (entry.kind === "directory") {
      children.push(taskName(entry.name, path));
    }
  }
  return { children, files };
}

export async function* directories(
  source: Source,
  directory: string,
  markers: readonly string[],
  name = "",
): AsyncGenerator<Directory> {
  const { children, files } = taskEntries(await source.list(directory), directory, markers);
  if (files.size && !name) {
    throw new Error("Place task files in a named directory under " + directory);
  }
  if (files.size || (name && !children.length)) {
    yield { directory, name, files };
  }
  // A task keeps its saved test cases in `cases/`, which is neither a task nor a namespace.
  const walked = files.size ? children.filter(child => child !== "cases") : children;
  for (const child of walked.sort()) {
    yield* directories(source, join(directory, child), markers, name ? name + "/" + child : child);
  }
}

/** A source that lists each directory at most once, however often it is asked. */
export function listedOnce(source: Source): Source {
  const listings = new Map<string, Promise<Entry[]>>();
  return {
    list(directory) {
      const listing = listings.get(directory) ?? source.list(directory);
      listings.set(directory, listing);
      return listing;
    },
    read: (directory, file) => source.read(directory, file),
  };
}

/** The rule every task file's text meets, however it was read. */
export function checkText(value: string, file: string) {
  if (!value.trim() || value.includes("\0")) {
    throw new Error("Expected nonempty text in " + file);
  }
  return value;
}

export function decode(bytes: Uint8Array, file: string) {
  return checkText(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), file);
}
