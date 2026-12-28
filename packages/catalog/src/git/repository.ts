import { codes, QuasitError } from "@quasit/core";

import { advance } from "./advance.js";
import { blobs } from "./blobs.js";
import { writeCommit } from "./commit/write.js";
import type { CommitRequest } from "./commit/fields.js";
import { commits, type CommitSummary } from "./history.js";
import { differing } from "./differing.js";
import { git, GitError } from "./command.js";
import { locate } from "./locate.js";
import { names } from "./names.js";
import { full } from "./object-name.js";
import { entries } from "./tree.js";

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
  const length = format === "sha256" ? 64 : 40;
  const named = (commit: string) => {
    if (full(commit).length !== length) throw new QuasitError(codes.invalid, "Expected a full object name: " + commit);
    return commit;
  };
  const { resolve, branch } = names(directory, named);
  const repository: GitRepository = {
    directory,
    resolve,
    branch,
    async holds(commit) {
      // An object git cannot read, or a borrowed store that is gone, also reads as missing, but only with an error.
      const { stdout, stderr } = await git(directory, ["cat-file", "--batch-check"], named(commit) + "\n");
      const error = stderr.toString("utf8").trim();
      if (error) throw new GitError(codes.invalid, "git cat-file: " + String(error.split("\n")[0]));
      // The type is the object's own, so a tag's name is not taken for the commit it points at.
      return stdout.toString("utf8").startsWith(commit + " commit ");
    },
    async isAncestor(ancestor, descendant) {
      const commits = await Promise.all([resolve(ancestor), resolve(descendant)]);
      const { status, stderr } = await git(directory, ["merge-base", "--is-ancestor", ...commits], "", [0, 1]);
      // A clean "no" is silent; git 2.39 also exits 1 when it cannot read a commit on the way.
      const text = stderr.toString("utf8").trim();
      if (status === 1 && text) throw new GitError(codes.invalid, "git merge-base: " + String(text.split("\n")[0]));
      return status === 0;
    },
    async shallow() {
      const { stdout } = await git(directory, ["rev-parse", "--is-shallow-repository"]);
      return stdout.toString("utf8").trim() === "true";
    },
    async tree(commit, path) {
      return entries(directory, named(commit), path);
    },
    async read(commit, paths) {
      return blobs(directory, named(commit), paths);
    },
    async differing(from, to, paths) {
      return differing(directory, named(from), named(to), paths);
    },
    commits: async (from, count, path) => commits(directory, named(from), count, path),
    commit: request => writeCommit(repository, named, request),
    advance: (ref, from, to) => advance(repository, named, ref, from, to),
  };
  return repository;
}
