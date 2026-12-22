import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";

import { decode, type Entry, type Source } from "./source.js";

async function checkPath(path: string) {
  if ((await realpath(path)) !== path) throw new Error("Unexpected symlink or noncanonical path: " + path);
}

/** A working tree, addressed by absolute paths, read without following a symlink anywhere. */
export const fileSource: Source = {
  async list(directory) {
    await checkPath(directory);
    const entries = await readdir(directory, { withFileTypes: true });
    return entries.map((entry): Entry => ({
      name: entry.name,
      kind: entry.isSymbolicLink() ? "link" : entry.isFile() ? "file" : entry.isDirectory() ? "directory" : "other",
    }));
  },
  async read(directory, file) {
    const path = join(directory, file);
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      await checkPath(path);
      const opened = await handle.stat();
      const current = await lstat(path);
      if (!opened.isFile() || opened.ino !== current.ino || opened.dev !== current.dev)
        throw new Error("Expected a stable regular file: " + path);
      return decode(await handle.readFile(), file);
    } finally {
      await handle.close();
    }
  },
};
