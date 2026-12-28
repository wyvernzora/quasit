import { basename, dirname } from "node:path/posix";

import { caseFileText } from "../case/overlaid.js";
import { isCaseFile } from "../case/file.js";
import type { GitRepository } from "../git/repository.js";
import { decode } from "../task/source.js";

import type { Workspace } from "./load.js";
import { mountTree } from "./tree/mount.js";
import { treeSource } from "./tree/source.js";

async function commitCases(repository: GitRepository, commit: string, directories: readonly string[]) {
  const caseDirectories = new Set(directories.map(directory => "tasks/" + directory + "/cases"));
  const paths = (await repository.tree(commit, "tasks"))
    .filter(({ mode }) => mode === "100644" || mode === "100755")
    .map(({ path }) => path)
    .filter(path => caseDirectories.has(dirname(path)) && isCaseFile(basename(path)));
  const texts = await repository.read(commit, paths);
  const cases = new Map<string, string>();
  paths.forEach((path, index) => {
    const text = caseFileText(texts[index] ?? new Uint8Array(), basename(path));
    if (text !== undefined) {
      cases.set(path, text);
    }
  });
  return cases;
}

async function commitMounts(repository: GitRepository, commit: string) {
  const prefix = commit.slice(0, 12) + ":";
  const file = "mounts.yaml";
  const entry = (await repository.tree(commit, file)).find(found => found.path === file);
  if (!entry) {
    return undefined;
  }
  if (entry.mode === "120000") {
    throw new Error("Symlink not allowed: " + prefix + file);
  }
  if (entry.mode !== "100644" && entry.mode !== "100755") {
    throw new Error("Expected a regular file: " + prefix + file);
  }
  const [bytes] = await repository.read(commit, [file]);
  return decode(bytes ?? new Uint8Array(), file);
}

/** A commit of a repository as a workspace, read entirely from its object store. */
export function gitWorkspace(repository: GitRepository, commit: string, markers: readonly string[]): Workspace {
  const prefix = commit.slice(0, 12) + ":";
  return {
    label: path => prefix + path,
    async tasks() {
      return treeSource(
        repository,
        commit,
        { root: "tasks", entries: await repository.tree(commit, "tasks") },
        markers,
      );
    },
    mount: path => mountTree(repository, commit, path, { markers, crossed: false }),
    cases: directories => commitCases(repository, commit, directories),
    mounts: () => commitMounts(repository, commit),
  };
}
