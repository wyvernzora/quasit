import { codes, QuasitError } from "@quasit/core";

import { git } from "./command.js";

/**
 * Refuse a repository whose config defines hooks (`hook.<name>.command` and `.event`), which git runs on a write
 * whatever `core.hooksPath` says. The read follows the config's includes, as git does when it runs them.
 */
export async function refuseConfigHooks(directory: string) {
  const { status } = await git(directory, ["config", "--name-only", "--get-regexp", "^hook\\."], { statuses: [0, 1] });
  if (status === 0) {
    throw new QuasitError(
      codes.invalid,
      "The repository's config defines hooks, which a write would run: remove its hook.* settings",
    );
  }
}
