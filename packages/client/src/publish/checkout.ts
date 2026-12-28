import { replayCases } from "../cases/replay.js";
import { taskFiles } from "../checkout/overlay.js";
import { draftVersion, publishDraft, writeDraft } from "../drafts/requests.js";
import { printable } from "../json/printable.js";
import { ClientError } from "../server/request.js";

import { publishedCases } from "./cases.js";
import { publishChanges } from "./changes.js";

/** The server's rule for a draft's name, checked before anything is sent, so a name cannot reach another route. */
const draftName = /^[a-z0-9][a-z0-9-]{0,62}$/;

export const shortCommit = (commit: string) => commit.slice(0, 12);

export interface PublishRequest {
  readonly server: string;
  readonly workspace: string;
  readonly draft: string;
  readonly message: string;
}

/**
 * Send the checkout's difference from the server's commit, its saved cases included, as the draft `draft`, after its
 * saved cases pass under its task files, and publish the draft with `message`. The draft is replaced in one write on
 * the commit the difference was computed against, which the server refuses once it runs another, since a draft on a
 * newer commit would undo what that commit changed.
 */
export async function publishCheckout(
  { server, workspace, draft, message }: PublishRequest,
  output: Pick<Console, "log" | "error">,
) {
  if (!draftName.test(draft)) {
    throw new ClientError("A draft name is 1 to 63 characters of a-z, 0-9 and -, and does not start with -");
  }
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
  // The cases the draft publishes, as it holds them, and not as the checkout may hold them by now.
  const cases = await publishedCases(root, commit, overlay);
  const replay = { found: cases, named: [], output, overlay: () => Promise.resolve(taskFiles(overlay)) };
  if ((await replayCases(server, replay)) !== 0) {
    throw new ClientError("A saved case failed, so nothing was published");
  }
  const version = await writeDraft(server, {
    name: draft,
    version: await draftVersion(server, draft),
    overlay,
    base: commit,
  });
  return publishDraft(server, { name: draft, version, message, base: commit });
}
