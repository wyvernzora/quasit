import { codes, QuasitError } from "@quasit/core";

import type { GitRepository } from "./repository.js";

/**
 * The text of `file` at the root of a commit, or undefined when the commit holds no entry of that name. Only a
 * regular blob is read, executable or not, and its bytes must be strict UTF-8; a symbolic link, a directory or a
 * submodule entry is refused, naming the file as `<first 12 characters of the commit>:<file>`.
 */
export async function rootFile(repository: GitRepository, commit: string, file: string) {
  const label = commit.slice(0, 12) + ":" + file;
  const entry = (await repository.tree(commit, file)).find(found => found.path === file);
  if (!entry) return undefined;
  if (entry.mode === "120000") throw new QuasitError(codes.invalid, "Symlink not allowed: " + label);
  if (entry.mode !== "100644" && entry.mode !== "100755")
    throw new QuasitError(codes.invalid, "Expected a regular file: " + label);
  const [bytes = new Uint8Array()] = await repository.read(commit, [file]);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new QuasitError(codes.invalid, "Expected UTF-8 text: " + label);
  }
}
