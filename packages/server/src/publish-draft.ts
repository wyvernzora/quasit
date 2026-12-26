import { messageRule, parseOverlay } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { taskFormats } from "./drivers.js";
import { Refusal } from "./pull-answer.js";
import { candidateCommit } from "./pull-candidate.js";
import type { PublishHost } from "./publish-gate.js";

/**
 * The overlay of the draft a publish names, once it is the version the publisher read and was made on `from`, the
 * deployed commit, the branch is still at `from`, and the catalog would write `message` and the overlay changes
 * something. Each refusal is a `Refusal`, in that order.
 */
export async function publishable(
  host: Pick<PublishHost, "drafts" | "repository" | "branch">,
  { name, version, message }: { name: string; version: number; message: string },
  from: string,
) {
  const draft = await host.drafts.read(name).catch(() => {
    throw new Refusal(codes.unavailable, "The drafts could not be read");
  });
  if (!draft) throw new Refusal("not_found", "No draft has this name");
  if (draft.version !== version) throw new Refusal("conflict", "The version is not the one stored");
  if (draft.base !== from)
    throw new Refusal("stale", `The draft was made on ${draft.base.slice(0, 12)}, not on the deployed commit`);
  // Not shallow, as a pull checks, so the branch's commit is the one a later pull would weigh. The refusal names no path.
  const at = await candidateCommit(host.repository, "The workspace", host.branch);
  if (at !== from)
    throw new Refusal("behind", `${host.branch} is at ${at.slice(0, 12)}, which no pull has deployed: pull first`);
  const rule = messageRule(message);
  if (rule !== undefined) throw new Refusal(codes.invalid, rule + " at /message");
  if (!Object.keys(draft.overlay).length)
    throw new Refusal(codes.invalid, "The draft changes nothing: it holds no file");
  return parseOverlay(draft.overlay, taskFormats);
}
