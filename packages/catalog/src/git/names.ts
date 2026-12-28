import { codes, QuasitError } from "@quasit/core";

import { git, GitError } from "./command.js";

/** What a ref or object name names in one git directory: its commit, and the local branch it is, if any. */
export function nameResolver(directory: string, fullName: (commit: string) => string) {
  async function resolve(name: string) {
    // No ref name or object name holds a colon; git reads one as the index or a path in a tree.
    if (name.includes(":")) {
      throw new QuasitError(
        codes.invalid,
        "Not a commit: " + JSON.stringify(name) + ": a colon names an index entry or a tree path",
      );
    }
    try {
      const { stdout } = await git(directory, ["rev-parse", "--verify", "--end-of-options", name + "^{commit}"]);
      return fullName(stdout.toString("utf8").trim());
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new GitError(codes.invalid, "Not a commit: " + JSON.stringify(name) + ": " + reason);
    }
  }
  async function branch(name: string) {
    await resolve(name);
    // A symbolic ref answers with the ref it points at; a name that is no ref, or one git finds ambiguous, with nothing.
    const { stdout } = await git(directory, [
      "rev-parse",
      "--verify",
      "--symbolic-full-name",
      "--end-of-options",
      name,
    ]);
    // Only git's newline goes: a ref name may end in other white space, such as a no-break space.
    const ref = stdout.toString("utf8").replace(/\n$/, "");
    return ref.startsWith("refs/heads/") ? ref : undefined;
  }
  return { resolve, branch };
}
