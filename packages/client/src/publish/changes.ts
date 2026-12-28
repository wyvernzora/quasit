import { checkoutGit } from "../checkout/git.js";
import { checkoutRoot, difference, serverCommit } from "../checkout/overlay.js";
import { ClientError } from "../server/request.js";

import { refuseUnsent } from "./unsent.js";

/**
 * The checkout's real top, the commit the server runs and the checkout's difference from it, as `check` computes it,
 * with its saved cases, or undefined when the server reads a working tree. A publish writes the difference as a
 * commit, so it refuses a workspace that is not the top of a git checkout before anything is sent, where `check` warns
 * and sends nothing, and a checkout whose `HEAD` does not descend from the server's commit, since its difference would
 * undo what that commit changed, and a change under `tasks/` that a draft cannot carry.
 */
export async function publishChanges(server: string, workspace: string, warn: (line: string) => void) {
  const root = await checkoutRoot(workspace);
  if (root === undefined) {
    throw new ClientError(
      `The workspace ${JSON.stringify(workspace)} is not the top of a git checkout, so nothing can be published from it`,
    );
  }
  const commit = await serverCommit(server);
  if (commit === undefined) {
    return undefined;
  }
  // Holding the commit is not enough: the difference of a checkout that is not on it undoes what the commit changed.
  if ((await checkoutGit(root, ["merge-base", "--is-ancestor", commit, "HEAD"], [1, 128])) === undefined) {
    throw new ClientError(
      `The checkout's HEAD does not descend from the server's commit ${commit.slice(0, 12)}: fetch it, rebase or merge the checkout onto it, then try again`,
    );
  }
  await refuseUnsent(root, commit);
  return { root, commit, overlay: await difference(workspace, commit, warn, true) };
}
