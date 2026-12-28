import { parseArgs } from "node:util";

import { replayCases } from "../cases/replay.js";
import { publishedCases } from "../publish/cases.js";
import { taskFiles } from "../checkout/overlay.js";
import { RejectedCheck } from "../drafts/refusal.js";
import { draftVersion, publishDraft, writeDraft } from "../drafts/requests.js";
import { printable } from "../json/printable.js";
import { publishChanges } from "../publish/changes.js";
import { ClientError } from "../server/request.js";

import { defaultServer } from "./list.js";

export const publishUsage =
  "Usage: quasit publish --message <text> [--server <url>] [--workspace <dir>] [--draft <name>]";

/** The server's rule for a draft's name, checked before anything is sent, so a name cannot reach another route. */
const draftName = /^[a-z0-9][a-z0-9-]{0,62}$/;

const short = (commit: string) => commit.slice(0, 12);

/**
 * Send the checkout's difference from the server's commit, its saved cases included, as the draft `draft`, after its
 * saved cases pass under its task files, and publish the draft with `message`. The draft is replaced in one write on
 * the commit the difference was computed against, which the server refuses once it runs another, since a draft on a
 * newer commit would undo what that commit changed.
 */
async function publish(
  server: string,
  workspace: string,
  draft: string,
  message: string,
  output: Pick<Console, "log" | "error">,
) {
  if (!draftName.test(draft))
    throw new ClientError("A draft name is 1 to 63 characters of a-z, 0-9 and -, and does not start with -");
  const changes = await publishChanges(server, workspace, line => {
    output.error(printable(line));
  });
  if (!changes)
    throw new ClientError("The server reads a working tree and names no commit, so there is nothing to publish to");
  const { root, commit, overlay } = changes;
  if (!Object.keys(overlay).length)
    throw new ClientError(
      `The checkout does not differ from the server's commit ${short(commit)}, so there is nothing to publish`,
    );
  // The cases the draft publishes, as it holds them, and not as the checkout may hold them by now.
  const cases = await publishedCases(root, commit, overlay);
  const replay = { found: cases, named: [], output, overlay: () => Promise.resolve(taskFiles(overlay)) };
  if ((await replayCases(server, replay)) !== 0) throw new ClientError("A saved case failed, so nothing was published");
  const version = await writeDraft(server, {
    name: draft,
    version: await draftVersion(server, draft),
    overlay,
    base: commit,
  });
  return publishDraft(server, { name: draft, version, message, base: commit });
}

/**
 * Handle the `publish` arguments that follow the executable's command: publish the checkout's changes through a draft,
 * print the server's answer as indented JSON and say on `error` that the checkout must fetch the new commit. Resolves
 * with 0, or prints why it stopped to `error`, and a check that refused it to `log`, and resolves with 1.
 */
export async function publishCommand(
  args: readonly string[],
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  let values: { server: string; workspace?: string; message?: string; draft: string };
  try {
    const options = {
      server: { type: "string", default: defaultServer },
      workspace: { type: "string" },
      message: { type: "string" },
      draft: { type: "string", default: "checkout" },
    } as const;
    values = parseArgs({ args: [...args], options, strict: true, allowPositionals: false }).values;
    if (values.message === undefined) throw new Error("Usage");
  } catch {
    output.error(publishUsage);
    return 1;
  }
  try {
    const workspace = values.workspace ?? process.cwd();
    const answer = await publish(values.server, workspace, values.draft, values.message, output);
    output.log(printable(JSON.stringify(answer, null, 2)));
    output.error(
      `The server's repository now holds ${short(answer.commit)}: fetch it and move the checkout onto it before its next check, run, test or publish`,
    );
    return 0;
  } catch (error) {
    if (error instanceof RejectedCheck)
      output.log(printable(JSON.stringify({ ...error.check, references: undefined }, null, 2)));
    output.error(error instanceof ClientError ? printable(error.message) : "The checkout could not be published");
    return 1;
  }
}
