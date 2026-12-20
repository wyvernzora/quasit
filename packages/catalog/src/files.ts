import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";

import { name as validName } from "./fields.js";

export interface Directory {
  directory: string;
  name: string;
  files: Set<string>;
}

const markers = ["task.yaml", "task.md", "task.ts"];

async function checkPath(path: string) {
  if ((await realpath(path)) !== path) throw new Error("Unexpected symlink or noncanonical path: " + path);
}

export async function* directories(directory: string, name = ""): AsyncGenerator<Directory> {
  await checkPath(directory);
  const entries = await readdir(directory, { withFileTypes: true });
  const children: string[] = [];
  const files = new Set<string>();
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error("Symlink not allowed: " + path);
    if (markers.includes(entry.name)) {
      if (!entry.isFile()) throw new Error("Expected a regular file: " + path);
      files.add(entry.name);
    } else if (entry.isDirectory()) children.push(validName(entry.name, path));
  }
  if (files.size && !name) throw new Error("Place task files in a named directory under " + directory);
  if (files.size || (name && !children.length)) yield { directory, name, files };
  for (const child of children.sort()) {
    yield* directories(join(directory, child), name ? name + "/" + child : child);
  }
}

export async function read(directory: string, file: string) {
  const path = join(directory, file);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    await checkPath(path);
    const opened = await handle.stat();
    const current = await lstat(path);
    if (!opened.isFile() || opened.ino !== current.ino || opened.dev !== current.dev)
      throw new Error("Expected a stable regular file: " + path);
    const value = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await handle.readFile());
    if (!value.trim() || value.includes("\0")) throw new Error("Expected nonempty text in " + file);
    return value;
  } finally {
    await handle.close();
  }
}
