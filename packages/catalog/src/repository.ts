import { codes, QuasitError } from "@quasit/core";

import { blobs } from "./blobs.js";
import { git } from "./git.js";
import { locate } from "./locate.js";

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
  /** Whether the object store holds this commit, so a lost commit tells apart from a failure to read the store. */
  holds(commit: string): Promise<boolean>;
  isAncestor(ancestor: string, descendant: string): Promise<boolean>;
  /** A shallow repository answers ancestry wrongly near its boundary. */
  shallow(): Promise<boolean>;
  /** Every entry at and below `path` in a commit, trees included, and the trees on the way to `path`. */
  tree(commit: string, path: string): Promise<TreeEntry[]>;
  /** The contents of blobs at paths that `tree` returned for the same commit, in order. */
  read(commit: string, paths: readonly string[]): Promise<Uint8Array[]>;
}

const objectName = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export function full(commit: string) {
  if (!objectName.test(commit)) throw new QuasitError(codes.invalid, "Expected a full object name: " + commit);
  return commit;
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
  async function resolve(name: string) {
    // No ref name or object name holds a colon; git reads one as the index or a path in a tree.
    if (name.includes(":"))
      throw new QuasitError(
        codes.invalid,
        "Not a commit: " + JSON.stringify(name) + ": a colon names an index entry or a tree path",
      );
    try {
      const { stdout } = await git(directory, ["rev-parse", "--verify", "--end-of-options", name + "^{commit}"]);
      return named(stdout.toString("utf8").trim());
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new QuasitError(codes.invalid, "Not a commit: " + JSON.stringify(name) + ": " + reason);
    }
  }
  return {
    directory,
    resolve,
    async holds(commit) {
      // An object git cannot read, or a borrowed store that is gone, also reads as missing, but only with an error.
      const { stdout, stderr } = await git(directory, ["cat-file", "--batch-check"], named(commit) + "\n");
      const error = stderr.toString("utf8").trim();
      if (error) throw new QuasitError(codes.invalid, "git cat-file: " + String(error.split("\n")[0]));
      // The type is the object's own, so a tag's name is not taken for the commit it points at.
      return stdout.toString("utf8").startsWith(commit + " commit ");
    },
    async isAncestor(ancestor, descendant) {
      const commits = await Promise.all([resolve(ancestor), resolve(descendant)]);
      const { status, stderr } = await git(directory, ["merge-base", "--is-ancestor", ...commits], "", [0, 1]);
      // A clean "no" is silent; git 2.39 also exits 1 when it cannot read a commit on the way.
      const text = stderr.toString("utf8").trim();
      if (status === 1 && text) throw new QuasitError(codes.invalid, "git merge-base: " + String(text.split("\n")[0]));
      return status === 0;
    },
    async shallow() {
      const { stdout } = await git(directory, ["rev-parse", "--is-shallow-repository"]);
      return stdout.toString("utf8").trim() === "true";
    },
    async tree(commit, path) {
      const { stdout } = await git(directory, ["ls-tree", "-r", "-t", "-z", named(commit), "--", path]);
      return stdout
        .toString("utf8")
        .split("\0")
        .filter(Boolean)
        .map(record => {
          const tab = record.indexOf("\t");
          const [mode = "", , object = ""] = record.slice(0, tab).split(" ");
          return { mode, object, path: record.slice(tab + 1) };
        });
    },
    async read(commit, paths) {
      return blobs(directory, named(commit), paths);
    },
  };
}
