import { messageRule, parseOverlay } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { taskFormats } from "../server/drivers.js";
import { failedStep, Refusal } from "../pull/answer.js";
import { candidateCommit } from "../pull/candidate.js";

import type { PublishHost } from "./gate.js";

/** A draft made on an older commit, refused with those of its paths whose files the deployed commit holds otherwise. */
export class StaleRefusal extends Refusal {
  constructor(
    base: string,
    readonly paths: readonly string[],
  ) {
    const files = paths.length === 1 ? "1 of its files differs" : `${String(paths.length)} of its files differ`;
    super("stale", `The draft was made on ${base.slice(0, 12)}, and ${files} in the deployed commit`);
  }
}

/** What a stale refusal answers besides its code. */
export interface StalePaths {
  readonly paths?: readonly string[];
}

/**
 * The overlay of the draft a publish names, once it is the version the publisher read and none of its files differs
 * between the commit it was made on and `from`, the deployed commit, the branch is still at `from`, and the catalog
 * would write `message` and the overlay changes something. A `base` the publisher names must be `from`, before anything
 * is compared. Each refusal is a `Refusal`, in that order. A draft made on an older commit is published as if made on
 * `from`, and is not rewritten.
 */
export async function publishable(
  host: Pick<PublishHost, "drafts" | "repository" | "branch">,
  { name, version, message, base }: { name: string; version: number; message: string; base?: string },
  from: string,
) {
  const draft = await host.drafts.read(name).catch(() => {
    throw new Refusal(codes.unavailable, "The drafts could not be read");
  });
  if (!draft) throw new Refusal("not_found", "No draft has this name");
  if (draft.version !== version) throw new Refusal("conflict", "The version is not the one stored");
  if (base !== undefined && base !== from)
    throw new Refusal("stale", `The publish named ${base.slice(0, 12)}, not the deployed commit`);
  if (draft.base !== from) {
    const paths = Object.keys(draft.overlay);
    const differing = await host.repository.differing(draft.base, from, paths).catch((error: unknown) => {
      throw failedStep(error, "The draft's commit could not be compared with the deployed commit");
    });
    if (differing.length) throw new StaleRefusal(draft.base, differing);
  }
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
