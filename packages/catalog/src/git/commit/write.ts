import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { codes, QuasitError } from "@quasit/core";

import { refuseConfigHooks } from "../config-hooks.js";
import { git } from "../command.js";
import type { Overlay } from "../../overlay/parse.js";
import { refuse } from "../../overlay/path.js";
import type { GitRepository } from "../repository.js";

import { checkCommit, type CommitRequest } from "./fields.js";

const text = (output: { stdout: Buffer }) => output.stdout.toString("utf8").trim();

/**
 * The mode each overlay path keeps, refusing a path whose entry in the parent is no regular file and a text whose
 * directory is a file there: the load of the same overlay over that commit refuses both too.
 */
async function modes(repository: Pick<GitRepository, "tree">, parent: string, overlay: Overlay) {
  const entries = new Map((await repository.tree(parent, "tasks")).map(entry => [entry.path, entry.mode]));
  const kept = new Map<string, string>();
  for (const [path, value] of overlay) {
    const mode = entries.get(path);
    if (mode !== undefined && mode !== "100644" && mode !== "100755") refuse(path, "Expected a regular file");
    if (mode) kept.set(path, mode);
    for (let at = path.indexOf("/"); value !== null && at >= 0; at = path.indexOf("/", at + 1)) {
      const directory = entries.get(path.slice(0, at));
      if (directory !== undefined && directory !== "040000")
        refuse(path, "Expected a directory at " + path.slice(0, at));
    }
  }
  return kept;
}

/**
 * Write the overlay over `parent`'s tree as one commit with that parent, and nothing else: no ref moves and the
 * repository's index is never read, since the tree is built in a temporary index outside the repository. Blobs are
 * hashed with no filter, so they hold exactly each text's UTF-8 whatever the repository's attributes say.
 */
export async function writeCommit(
  repository: Pick<GitRepository, "directory" | "resolve" | "tree">,
  named: (commit: string) => string,
  request: CommitRequest,
) {
  checkCommit(request);
  const { directory } = repository;
  const { parent, overlay, author, message } = request;
  if ((await repository.resolve(named(parent))) !== parent)
    throw new QuasitError(codes.invalid, "Not a commit: " + JSON.stringify(parent));
  const kept = await modes(repository, parent, overlay);
  await refuseConfigHooks(directory);
  const temporary = await mkdtemp(join(tmpdir(), "quasit-commit-"));
  try {
    const index = { GIT_INDEX_FILE: join(temporary, "index") };
    const texts = [...overlay.values()].filter(value => value !== null);
    const files = texts.map((_, at) => join(temporary, String(at)));
    await Promise.all(texts.map((value, at) => writeFile(files[at] ?? "", value, "utf8")));
    const hashing = ["hash-object", "-w", "--no-filters", "--stdin-paths"];
    const blobs = texts.length ? text(await git(directory, hashing, files.join("\n") + "\n")).split("\n") : [];
    // Mode 0 removes the path; the object name beside it is ignored but must have the repository's length.
    const absent = "0 " + "0".repeat(parent.length);
    const lines = [...overlay].map(([path, value]) =>
      value === null ? absent + "\t" + path : (kept.get(path) ?? "100644") + " " + String(blobs.shift()) + "\t" + path,
    );
    await git(directory, ["read-tree", parent], "", [0], index);
    await git(directory, ["update-index", "-z", "--index-info"], lines.map(line => line + "\0").join(""), [0], index);
    const tree = text(await git(directory, ["write-tree"], "", [0], index));
    if (tree === text(await git(directory, ["rev-parse", "--verify", parent + "^{tree}"])))
      throw new QuasitError(codes.invalid, "The files change nothing in commit " + parent);
    const identity = {
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_COMMITTER_NAME: author.name,
      GIT_COMMITTER_EMAIL: author.email,
    };
    const committing = ["commit-tree", "--no-gpg-sign", "-p", parent, "-F", "-", tree];
    return named(text(await git(directory, committing, message, [0], identity)));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
