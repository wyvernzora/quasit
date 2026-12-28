import { GitError } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { describe } from "../server/stages.js";

/** The codes only a publish refuses with. */
type PublishCode = "conflict" | "stale" | "behind" | "invalid" | "draft_dirty";

/**
 * A pull's or a publish's refusal: its code and the sentence that says why, which names no secret and no value of a
 * file, the commit it was refused for, when one is known, and the sentence an answer may carry instead of the reason.
 */
export class Refusal extends Error {
  constructor(
    readonly code: "not_fast_forward" | "rejected" | "unavailable" | "closed" | "workspace_busy" | PublishCode,
    readonly reason: string,
    readonly to?: string,
    readonly answer = reason,
  ) {
    super(reason);
  }
}

/** Refuse a step that failed. Only the log quotes what a failed git command printed: an answer says `sentence`. */
export function failedStep(error: unknown, sentence: string, to?: string) {
  return new Refusal("rejected", describe(error, sentence), to, error instanceof GitError ? sentence : undefined);
}

/** The commit deployed now, the one before, and whether the pull moved it. */
export interface PullAnswer {
  readonly commit: string;
  readonly previous: string;
  readonly changed: boolean;
}

/** A pull's answer, or the code it was refused with. */
export type Pulled = PullAnswer | { readonly code: Refusal["code"] };

export type Pull = () => Promise<Pulled>;

/** The pull's refusal, as `closed` if it failed a check after shutdown began, because then nothing could apply. */
export function closedIf(ended: string | undefined, error: unknown) {
  const refusal = error instanceof Refusal ? error : new Refusal("rejected", describe(error, "The pull failed"));
  const checked = refusal.code === "rejected" || refusal.code === "not_fast_forward";
  return ended !== undefined && checked ? new Refusal(codes.closed, ended, refusal.to) : refusal;
}
