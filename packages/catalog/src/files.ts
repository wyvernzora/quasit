import { constants } from "node:fs";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";

import { decode, type Entry, type Source } from "./source.js";
import type { Workspace } from "./workspace.js";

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

/**
 * The working tree at `root`, a canonical path, labelled from `base`, the path the caller gave. A mount's path is a
 * plain directory under the root, a checked-out submodule included; listing it checks every component is canonical.
 */
export function diskWorkspace(base: string, root: string): Workspace {
  async function mount(path: string) {
    const directory = join(root, path);
    const found = await stat(directory).catch(() => undefined);
    if (!found) throw new Error("No such directory: " + directory);
    if (!found.isDirectory()) throw new Error("Expected a directory: " + directory);
    return { source: fileSource, root: directory };
  }
  return {
    label: path => join(base, path),
    directory: path => join(root, path),
    tasks: () => mount("tasks"),
    async workflows() {
      // Without workflows/ there are none; anything else there is read as tasks/ would be. Only an entry spelled
      // exactly so counts, as in a commit, since a case-insensitive file system would also find `Workflows`.
      const listed = await fileSource.list(root);
      return listed.some(({ name }) => name === "workflows") ? mount("workflows") : undefined;
    },
    mount,
    async mounts() {
      try {
        return await fileSource.read(root, "mounts.yaml");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    },
  };
}
