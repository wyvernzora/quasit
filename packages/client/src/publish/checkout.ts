import { replayCases } from "../cases/replay.js";
import { taskFiles } from "../checkout/overlay.js";
import { pushChanges } from "../drafts/requests.js";
import { printable } from "../json/printable.js";
import { ClientError } from "../server/request.js";

import { publishedCases } from "./cases.js";
import { publishChanges } from "./changes.js";

export const shortCommit = (commit: string) => commit.slice(0, 12);

export interface PublishRequest {
  readonly server: string;
  readonly workspace: string;
  readonly message: string;
}

/**
 * Push the checkout's difference from the server's commit, its saved cases included, with `message`, once its saved
 * cases pass under its task files. The server publishes it only over a clean draft, so no change made on the server is
 * replaced, and only on the commit the difference was computed against, since a publish on a newer commit would undo
 * what that commit changed. The draft's files are never written.
 */
export async function publishCheckout(
  { server, workspace, message }: PublishRequest,
  output: Pick<Console, "log" | "error">,
) {
  const changes = await publishChanges(server, workspace, line => {
    output.error(printable(line));
  });
  if (!changes) {
    throw new ClientError("The server reads a working tree and names no commit, so there is nothing to publish to");
  }
  const { root, commit, overlay } = changes;
  if (!Object.keys(overlay).length) {
    throw new ClientError(
      `The checkout does not differ from the server's commit ${shortCommit(commit)}, so there is nothing to publish`,
    );
  }
  // The cases the push publishes, as it holds them, and not as the checkout may hold them by now.
  const cases = await publishedCases(root, commit, overlay);
  const replay = { found: cases, named: [], output, overlay: () => Promise.resolve(taskFiles(overlay)) };
  if ((await replayCases(server, replay)) !== 0) {
    throw new ClientError("A saved case failed, so nothing was published");
  }
  return pushChanges(server, { overlay, message, base: commit });
}
