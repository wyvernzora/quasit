import { advance } from "./advance.js";
import { blobs } from "./blobs.js";
import { git } from "./command.js";
import type { CommitRequest } from "./commit/fields.js";
import { writeCommit } from "./commit/write.js";
import { differing } from "./differing.js";
import { commits, type CommitSummary } from "./history.js";
import { locate } from "./locate.js";
import { nameResolver } from "./names.js";
import { fullNameOf } from "./object-name.js";
import { holdsCommit, isAncestor, isShallow } from "./store.js";
import { treeEntries } from "./tree.js";

export interface TreeEntry {
  /** The octal mode `ls-tree` prints, such as `100644`, `040000`, `120000` or `160000`. */
  mode: string;
  /** The entry's object name: for a submodule entry, the commit it records. */
  object: string;
  path: string;
}

/** A git repository opened for reading. Every commit it takes or returns is a full object name. */
export interface GitRepository {
  /** The git directory every call reads. */
  readonly directory: string;
  /** The commit a ref or object name points at. */
  resolve(name: string): Promise<string>;
  /** The full name of the local branch a ref names, or `undefined` for a name of a commit that is no local branch. */
  branch(name: string): Promise<string | undefined>;
  /** Whether the object store holds this commit, so a lost commit tells apart from a failure to read the store. */
  holds(commit: string): Promise<boolean>;
  isAncestor(ancestor: string, descendant: string): Promise<boolean>;
  /** A shallow repository answers ancestry wrongly near its boundary. */
  shallow(): Promise<boolean>;
  /** Every entry at and below `path` in a commit, trees included, and the trees on the way to `path`. */
  tree(commit: string, path: string): Promise<TreeEntry[]>;
  /** The contents of blobs at paths that `tree` returned for the same commit, in order. */
  read(commit: string, paths: readonly string[]): Promise<Uint8Array[]>;
  /** The paths of `paths` whose file is not the same in the trees of two commits, sorted. */
  differing(from: string, to: string, paths: readonly string[]): Promise<string[]>;
  /** The commits from `from` along first parents, newest first, at most `count`, with `path` only those that changed it. */
  commits(from: string, count: number, path?: string): Promise<CommitSummary[]>;
  /** Write the overlay over the parent's tree as one new commit, moving no ref, and answer its full object name. */
  commit(request: CommitRequest): Promise<string>;
  /** Move the local branch `ref` from the commit `from` to `to` only if it is at `from` now, answering whether it moved. */
  advance(ref: string, from: string, to: string): Promise<boolean>;
}

export async function gitRepository(path: string): Promise<GitRepository> {
  return gitDirectory(await locate(path));
}

/** Open a git directory itself, such as a submodule's store, with no lookup. */
export async function gitDirectory(directory: string): Promise<GitRepository> {
  // A prefix of a longer name is no full name, so each repository takes only its own length.
  const format = (await git(directory, ["rev-parse", "--show-object-format"])).stdout.toString("utf8").trim();
  const fullName = fullNameOf(format === "sha256" ? 64 : 40);
  const { resolve, branch } = nameResolver(directory, fullName);
  const repository: GitRepository = {
    directory,
    resolve,
    branch,
    holds: commit => holdsCommit(directory, fullName, commit),
    isAncestor: (ancestor, descendant) => isAncestor(directory, resolve, ancestor, descendant),
    shallow: () => isShallow(directory),
    async tree(commit, path) {
      return treeEntries(directory, fullName(commit), path);
    },
    async read(commit, paths) {
      return blobs(directory, fullName(commit), paths);
    },
    async differing(from, to, paths) {
      return differing(directory, fullName(from), fullName(to), paths);
    },
    commits: async (from, count, path) => commits(directory, fullName(from), count, path),
    commit: request => writeCommit(repository, fullName, request),
    advance: (ref, from, to) => advance(repository, fullName, { ref, from, to }),
  };
  return repository;
}
