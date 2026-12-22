import { codes, inMemoryCatalog, QuasitError, type TaskCatalog } from "@quasit/core";

import type { GitRepository } from "./repository.js";
import { decode, type Entry, type Source } from "./source.js";
import { collect, markers as markersOf, message, type Formats } from "./tasks.js";

function kind(mode: string, label: string): Entry["kind"] {
  if (mode === "100644" || mode === "100755") return "file";
  if (mode === "040000") return "directory";
  if (mode === "120000") return "link";
  if (mode === "160000") throw new Error("Submodule not allowed under tasks/: " + label);
  return "other";
}

/**
 * Hold a commit's tasks/ tree in memory as a source. Directories are labelled
 * `<commit prefix>:tasks/...`, so errors name each file as git would address it.
 */
async function treeSource(repository: GitRepository, commit: string, markers: readonly string[]): Promise<Source> {
  const prefix = commit.slice(0, 12) + ":";
  const lists = new Map<string, Entry[]>();
  const list = (path: string) => lists.get(path) ?? lists.set(path, []).get(path) ?? [];
  const wanted: string[] = [];
  for (const { mode, path } of await repository.tree(commit, "tasks")) {
    const type = kind(mode, prefix + path);
    if (type === "directory") list(path);
    const slash = path.lastIndexOf("/");
    if (slash < 0) {
      if (type === "link") throw new Error("Symlink not allowed: " + prefix + path);
      continue;
    }
    const name = path.slice(slash + 1);
    list(path.slice(0, slash)).push({ name, kind: type });
    if (type === "file" && markers.includes(name)) wanted.push(path);
  }
  const blobs = await repository.read(commit, wanted);
  const files = new Map(wanted.map((path, index) => [path, blobs[index]]));
  return {
    list(directory) {
      const entries = lists.get(directory.slice(prefix.length));
      return entries ? Promise.resolve(entries) : Promise.reject(new Error("No such directory: " + directory));
    },
    read(directory, file) {
      const bytes = files.get(directory.slice(prefix.length) + "/" + file);
      if (!bytes) return Promise.reject(new Error("Expected a regular file: " + directory + "/" + file));
      return Promise.resolve(decode(bytes, file));
    },
  };
}

/**
 * Load the tasks/ tree at one commit, eagerly and once: a commit never changes, so there is
 * nothing to refresh. Every snapshot returns those tasks and the commit's full object name.
 */
export async function gitCatalog(formats: Formats, repository: GitRepository, commit: string): Promise<TaskCatalog> {
  const resolved = await repository.resolve(commit);
  const root = resolved.slice(0, 12) + ":tasks";
  let catalog: TaskCatalog;
  try {
    catalog = inMemoryCatalog(
      await collect(formats, await treeSource(repository, resolved, markersOf(formats)), root),
      resolved,
    );
  } catch (error) {
    if (error instanceof QuasitError) throw error;
    throw new QuasitError(codes.invalid, root + ": " + message(error));
  }
  await catalog.snapshot();
  return catalog;
}
