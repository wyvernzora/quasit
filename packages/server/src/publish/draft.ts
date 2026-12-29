import type { PublishDraftBody } from "@quasit/api";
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

/** The code of a push refused because the draft holds files, which a push never replaces. */
export const dirtyCode = "draft_dirty";

/**
 * The draft a publish reads, once it is the version `ask` names, or, for a push, once it is clean. Each refusal is a
 * `Refusal`.
 */
async function matchedDraft(host: Pick<PublishHost, "drafts">, ask: PublishDraftBody) {
  const draft = await host.drafts.read().catch(() => {
    throw new Refusal(codes.unavailable, "The draft could not be read");
  });
  if (ask.overlay === undefined && draft.version !== ask.version) {
    throw new Refusal("conflict", "The version is not the one stored");
  }
  if (ask.overlay !== undefined && Object.keys(draft.overlay).length) {
    throw new Refusal(dirtyCode, "The draft holds files that are not published");
  }
  return draft;
}

/**
 * What a publish commits, the draft's overlay or a push's, and the version of the draft it read, once the draft
 * matches `ask`, none of the draft's files differs between the commit it was made on and `from`, the deployed commit,
 * the branch is still at `from`, and the catalog would write `message` and the overlay changes something. A `base` the
 * publisher names must be `from`, before anything is compared. Each refusal is a `Refusal`, in that order. A draft made
 * on an older commit is published as if made on `from`, and is not rewritten. A clean draft is on `from`, so a push
 * compares nothing.
 */
export async function publishable(
  host: Pick<PublishHost, "drafts" | "repository" | "branch">,
  ask: PublishDraftBody,
  from: string,
) {
  const draft = await matchedDraft(host, ask);
  const { message, base } = ask;
  if (base !== undefined && base !== from) {
    throw new Refusal("stale", `The publish named ${base.slice(0, 12)}, not the deployed commit`);
  }
  if (draft.base !== from) {
    const paths = Object.keys(draft.overlay);
    const differing = await host.repository.differing(draft.base, from, paths).catch((error: unknown) => {
      throw failedStep(error, "The draft's commit could not be compared with the deployed commit");
    });
    if (differing.length) {
      throw new StaleRefusal(draft.base, differing);
    }
  }
  // Not shallow, as a pull checks, so the branch's commit is the one a later pull would weigh. The refusal names no path.
  const at = await candidateCommit(host.repository, "The workspace", host.branch);
  if (at !== from) {
    throw new Refusal("behind", `${host.branch} is at ${at.slice(0, 12)}, which no pull has deployed: pull first`);
  }
  const rule = messageRule(message);
  if (rule !== undefined) {
    throw new Refusal(codes.invalid, rule + " at /message");
  }
  const overlay = ask.overlay ?? draft.overlay;
  if (!Object.keys(overlay).length) {
    throw new Refusal(codes.invalid, "The draft changes nothing: it holds no file");
  }
  return { overlay: parseOverlay(overlay, taskFormats), version: draft.version };
}
