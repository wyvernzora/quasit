import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { codes, QuasitError } from "@quasit/core";

import type { Overlay } from "../../overlay/parse.js";
import { refuse } from "../../overlay/path.js";
import { git } from "../command.js";
import { refuseConfigHooks } from "../config-hooks.js";
import type { GitRepository } from "../repository.js";

import { checkCommit, type CommitIdentity, type CommitRequest } from "./fields.js";

const outputText = (output: { stdout: Buffer }) => output.stdout.toString("utf8").trim();

/**
 * The mode each overlay path keeps, refusing a path whose entry in the parent is no regular file and a text whose
 * directory is a file there: the load of the same overlay over that commit refuses both too.
 */
async function keptModes(repository: Pick<GitRepository, "tree">, parent: string, overlay: Overlay) {
  const entries = new Map((await repository.tree(parent, "tasks")).map(entry => [entry.path, entry.mode]));
  const modes = new Map<string, string>();
  for (const [path, value] of overlay) {
    const mode = entries.get(path);
    if (mode !== undefined && mode !== "100644" && mode !== "100755") {
      refuse(path, "Expected a regular file");
    }
    if (mode) {
      modes.set(path, mode);
    }
    for (let slash = path.indexOf("/"); value !== null && slash >= 0; slash = path.indexOf("/", slash + 1)) {
      const directory = entries.get(path.slice(0, slash));
      if (directory !== undefined && directory !== "040000") {
        refuse(path, "Expected a directory at " + path.slice(0, slash));
      }
    }
  }
  return modes;
}

/** The `update-index --index-info` lines that write each overlay path, its blob taken in order from `blobs`. */
function indexLines(overlay: Overlay, modes: ReadonlyMap<string, string>, blobs: string[], parent: string) {
  // Mode 0 removes the path; the object name beside it is ignored but must have the repository's length.
  const absent = "0 " + "0".repeat(parent.length);
  return [...overlay].map(([path, value]) =>
    value === null ? absent + "\t" + path : (modes.get(path) ?? "100644") + " " + String(blobs.shift()) + "\t" + path,
  );
}

function identityEnvironment(author: CommitIdentity) {
  return {
    GIT_AUTHOR_NAME: author.name,
    GIT_AUTHOR_EMAIL: author.email,
    GIT_COMMITTER_NAME: author.name,
    GIT_COMMITTER_EMAIL: author.email,
  };
}

/**
 * Write the overlay over `parent`'s tree as one commit with that parent, and nothing else: no ref moves and the
 * repository's index is never read, since the tree is built in a temporary index outside the repository. Blobs are
 * hashed with no filter, so they hold exactly each text's UTF-8 whatever the repository's attributes say.
 */
export async function writeCommit(
  repository: Pick<GitRepository, "directory" | "resolve" | "tree">,
  fullName: (commit: string) => string,
  request: CommitRequest,
) {
  checkCommit(request);
  const { directory } = repository;
  const { parent, overlay, author, message } = request;
  if ((await repository.resolve(fullName(parent))) !== parent) {
    throw new QuasitError(codes.invalid, "Not a commit: " + JSON.stringify(parent));
  }
  const modes = await keptModes(repository, parent, overlay);
  await refuseConfigHooks(directory);
  const temporary = await mkdtemp(join(tmpdir(), "quasit-commit-"));
  try {
    const index = { GIT_INDEX_FILE: join(temporary, "index") };
    const texts = [...overlay.values()].filter(value => value !== null);
    const files = texts.map((_, position) => join(temporary, String(position)));
    await Promise.all(texts.map((value, position) => writeFile(files[position] ?? "", value, "utf8")));
    const hashing = ["hash-object", "-w", "--no-filters", "--stdin-paths"];
    const input = files.join("\n") + "\n";
    const blobs = texts.length ? outputText(await git(directory, hashing, { input })).split("\n") : [];
    const lines = indexLines(overlay, modes, blobs, parent);
    await git(directory, ["read-tree", parent], { environment: index });
    const info = { input: lines.map(line => line + "\0").join(""), environment: index };
    await git(directory, ["update-index", "-z", "--index-info"], info);
    const tree = outputText(await git(directory, ["write-tree"], { environment: index }));
    if (tree === outputText(await git(directory, ["rev-parse", "--verify", parent + "^{tree}"]))) {
      throw new QuasitError(codes.invalid, "The files change nothing in commit " + parent);
    }
    const committing = ["commit-tree", "--no-gpg-sign", "-p", parent, "-F", "-", tree];
    const commit = { input: message, environment: identityEnvironment(author) };
    return fullName(outputText(await git(directory, committing, commit)));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
