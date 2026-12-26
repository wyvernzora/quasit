import { codes } from "@quasit/core";

import { describe } from "./stages.js";

/** A pull's refusal: its code and the sentence that says why, which names no secret and no value of a file. */
export class Refusal extends Error {
  constructor(
    readonly code: "not_fast_forward" | "rejected" | "unavailable" | "closed",
    readonly reason: string,
    readonly to?: string,
  ) {
    super(reason);
  }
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
