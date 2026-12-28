import { basename, dirname } from "node:path/posix";

import { isCaseFile } from "../case/file.js";
import type { GitRepository } from "../git/repository.js";
import { decode } from "../task/source.js";
import { caseFileText } from "../case/overlaid.js";

import { submoduleStore } from "./submodule-store.js";
import { treeSource } from "./tree-source.js";
import type { Tree, Workspace } from "./load.js";

/**
 * The tree at `path` in a commit. Each component must be a directory there, except that one may be a submodule
 * entry: the rest of the path is then read inside the submodule's own store at exactly the commit it records.
 */
async function mountTree(
  repository: GitRepository,
  commit: string,
  path: string,
  markers: readonly string[],
  crossed = false,
): Promise<Tree> {
  const prefix = commit.slice(0, 12) + ":";
  // With -t, ls-tree lists each tree on the way to the path, then the path's own tree and all below it.
  const entries = await repository.tree(commit, path || ".");
  if (!path || entries.some(entry => entry.path === path && entry.mode === "040000"))
    return treeSource(repository, commit, markers, path, entries);
  const parts = path.split("/");
  const depth = parts.findIndex(
    (_, index) => !entries.some(entry => entry.path === parts.slice(0, index + 1).join("/")),
  );
  const next = parts.slice(0, depth < 0 ? parts.length : depth + 1).join("/");
  const entry =
    entries.find(found => found.path === next) ??
    (await repository.tree(commit, next)).find(found => found.path === next);
  if (entry?.mode === "160000") {
    if (crossed) throw new Error("A mount may cross only one submodule entry: " + prefix + next);
    const store = await submoduleStore(repository, next, entry.object);
    return mountTree(store, entry.object, path.slice(next.length + 1), markers, true);
  }
  if (entry?.mode === "120000") throw new Error("Symlink not allowed: " + prefix + next);
  throw new Error((entry && next === path ? "Expected a directory: " : "No such directory: ") + prefix + path);
}

/** A commit of a repository as a workspace, read entirely from its object store. */
export function gitWorkspace(repository: GitRepository, commit: string, markers: readonly string[]): Workspace {
  const prefix = commit.slice(0, 12) + ":";
  return {
    label: path => prefix + path,
    async tasks() {
      return treeSource(repository, commit, markers, "tasks", await repository.tree(commit, "tasks"));
    },
    mount: path => mountTree(repository, commit, path, markers),
    async cases(directories) {
      const held = new Set(directories.map(directory => "tasks/" + directory + "/cases"));
      const paths = (await repository.tree(commit, "tasks"))
        .filter(({ mode }) => mode === "100644" || mode === "100755")
        .map(({ path }) => path)
        .filter(path => held.has(dirname(path)) && isCaseFile(basename(path)));
      const texts = await repository.read(commit, paths);
      const cases = new Map<string, string>();
      paths.forEach((path, at) => {
        const text = caseFileText(texts[at] ?? new Uint8Array(), basename(path));
        if (text !== undefined) cases.set(path, text);
      });
      return cases;
    },
    async mounts() {
      const file = "mounts.yaml";
      const entry = (await repository.tree(commit, file)).find(found => found.path === file);
      if (!entry) return undefined;
      if (entry.mode === "120000") throw new Error("Symlink not allowed: " + prefix + file);
      if (entry.mode !== "100644" && entry.mode !== "100755")
        throw new Error("Expected a regular file: " + prefix + file);
      const [bytes] = await repository.read(commit, [file]);
      return decode(bytes ?? new Uint8Array(), file);
    },
  };
}
