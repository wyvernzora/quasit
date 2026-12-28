import { codes, QuasitError } from "@quasit/core";

import { refuseConfigHooks } from "./config-hooks.js";
import { git } from "./command.js";
import type { GitRepository } from "./repository.js";

/**
 * Move the branch `ref` from `from` to `to` in one compare-and-swap, so a branch that moved meanwhile stays where it is:
 * `true` when it moved, `false` when it was not at `from`. What git says of a ref that is elsewhere differs by ref
 * backend and version, so after a failure the ref itself is read: a failure with the ref still at `from` rejects.
 */
export async function advance(
  repository: Pick<GitRepository, "directory" | "resolve">,
  named: (commit: string) => string,
  ref: string,
  from: string,
  to: string,
) {
  const { directory } = repository;
  // The prefix comes first, so no ref name reaches git as an option.
  if (!ref.startsWith("refs/heads/") || (await git(directory, ["check-ref-format", ref], "", [0, 1])).status !== 0)
    throw new QuasitError(
      codes.invalid,
      "Expected the full name of a local branch, refs/heads/…: " + JSON.stringify(ref),
    );
  for (const commit of [from, to])
    if ((await repository.resolve(named(commit))) !== commit)
      throw new QuasitError(codes.invalid, "Not a commit: " + JSON.stringify(commit));
  // A symbolic ref would move whatever it points at, which need not be a branch.
  if ((await git(directory, ["symbolic-ref", "-q", ref], "", [0, 1])).status === 0)
    throw new QuasitError(codes.invalid, "The branch " + JSON.stringify(ref) + " is a symbolic ref");
  await refuseConfigHooks(directory);
  try {
    await git(directory, ["update-ref", "--no-deref", "--end-of-options", ref, to, from]);
    return true;
  } catch (error) {
    // Exactly the named ref: a lookup by name could find a tag called like it once the branch is gone.
    const { stdout } = await git(directory, ["for-each-ref", "--format=%(objectname) %(refname)", ref]);
    const lines = stdout.toString("utf8").split("\n");
    if (!lines.includes(from + " " + ref)) return false;
    throw error;
  }
}
