import { codes } from "@quasit/core";

import { git, GitError } from "./command.js";

export async function holdsCommit(directory: string, fullName: (commit: string) => string, commit: string) {
  // An object git cannot read, or a borrowed store that is gone, also reads as missing, but only with an error.
  const { stdout, stderr } = await git(directory, ["cat-file", "--batch-check"], { input: fullName(commit) + "\n" });
  const error = stderr.toString("utf8").trim();
  if (error) {
    throw new GitError(codes.invalid, "git cat-file: " + String(error.split("\n")[0]));
  }
  // The type is the object's own, so a tag's name is not taken for the commit it points at.
  return stdout.toString("utf8").startsWith(commit + " commit ");
}

export async function isAncestor(
  directory: string,
  resolve: (name: string) => Promise<string>,
  ancestor: string,
  descendant: string,
) {
  const commits = await Promise.all([resolve(ancestor), resolve(descendant)]);
  const { status, stderr } = await git(directory, ["merge-base", "--is-ancestor", ...commits], { statuses: [0, 1] });
  // A clean "no" is silent; git 2.39 also exits 1 when it cannot read a commit on the way.
  const text = stderr.toString("utf8").trim();
  if (status === 1 && text) {
    throw new GitError(codes.invalid, "git merge-base: " + String(text.split("\n")[0]));
  }
  return status === 0;
}

export async function isShallow(directory: string) {
  const { stdout } = await git(directory, ["rev-parse", "--is-shallow-repository"]);
  return stdout.toString("utf8").trim() === "true";
}
