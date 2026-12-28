import { join } from "node:path";

import { name as validName } from "../manifest/fields.js";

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

export interface Directory {
  directory: string;
  name: string;
  files: Set<string>;
}

export async function* directories(
  source: Source,
  directory: string,
  markers: readonly string[],
  name = "",
): AsyncGenerator<Directory> {
  const children: string[] = [];
  const files = new Set<string>();
  for (const entry of await source.list(directory)) {
    const path = join(directory, entry.name);
    if (entry.kind === "link") throw new Error("Symlink not allowed: " + path);
    if (markers.includes(entry.name)) {
      if (entry.kind !== "file") throw new Error("Expected a regular file: " + path);
      files.add(entry.name);
    } else if (entry.kind === "directory") children.push(validName(entry.name, path));
  }
  if (files.size && !name) throw new Error("Place task files in a named directory under " + directory);
  if (files.size || (name && !children.length)) yield { directory, name, files };
  // A task keeps its saved test cases in `cases/`, which is neither a task nor a namespace.
  const walked = files.size ? children.filter(child => child !== "cases") : children;
  for (const child of walked.sort()) {
    yield* directories(source, join(directory, child), markers, name ? name + "/" + child : child);
  }
}

/** The rule every task file's text meets, however it was read. */
export function checkText(value: string, file: string) {
  if (!value.trim() || value.includes("\0")) throw new Error("Expected nonempty text in " + file);
  return value;
}

export function decode(bytes: Uint8Array, file: string) {
  return checkText(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), file);
}
