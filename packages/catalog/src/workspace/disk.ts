import { constants } from "node:fs";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";

import { isCaseFile } from "../case/file.js";
import { decode, type Entry, type Source } from "../task/source.js";
import { caseFileText } from "../case/overlaid.js";

import type { Workspace } from "./load.js";

async function checkPath(path: string) {
  if ((await realpath(path)) !== path) {
    throw new Error("Unexpected symlink or noncanonical path: " + path);
  }
}

/** A regular file's bytes, read without following a symlink and only if it stays the file it was opened as. */
async function readBytes(directory: string, file: string) {
  const path = join(directory, file);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    await checkPath(path);
    const opened = await handle.stat();
    const current = await lstat(path);
    if (!opened.isFile() || opened.ino !== current.ino || opened.dev !== current.dev) {
      throw new Error("Expected a stable regular file: " + path);
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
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
    return decode(await readBytes(directory, file), file);
  },
};

/** The case files of the task directories at `directories` under `tasks`, a canonical path, by path from `root`. */
async function diskCases(root: string, directories: readonly string[]) {
  const cases = new Map<string, string>();
  for (const directory of directories) {
    const casesDirectory = join(root, "tasks", directory, "cases");
    // The walk refuses a link named cases beside task files, so the directory is real or absent.
    const entries = await readdir(casesDirectory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.filter(found => found.isFile() && isCaseFile(found.name))) {
      const text = caseFileText(await readBytes(casesDirectory, entry.name), entry.name);
      if (text !== undefined) {
        cases.set(["tasks", directory, "cases", entry.name].join("/"), text);
      }
    }
  }
  return cases;
}

/**
 * The working tree at `root`, a canonical path, labelled from `base`, the path the caller gave. A mount's path is a
 * plain directory under the root, a checked-out submodule included; listing it checks every component is canonical.
 */
export function diskWorkspace(base: string, root: string): Workspace {
  async function mount(path: string) {
    const directory = join(root, path);
    const found = await stat(directory).catch(() => undefined);
    if (!found) {
      throw new Error("No such directory: " + directory);
    }
    if (!found.isDirectory()) {
      throw new Error("Expected a directory: " + directory);
    }
    return { source: fileSource, root: directory };
  }
  return {
    label: path => join(base, path),
    tasks: () => mount("tasks"),
    mount,
    cases: directories => diskCases(root, directories),
    async mounts() {
      try {
        return await fileSource.read(root, "mounts.yaml");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return undefined;
        }
        throw error;
      }
    },
  };
}
