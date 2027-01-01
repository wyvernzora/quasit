import { lockHeads } from "../../store/saved/draft/heads.js";
import { keepValidation } from "../../store/saved/reviews/store.js";
import { contextIdOf } from "../check/context.js";
import type { CheckFailure, CheckReport } from "../check/result.js";
import { type CheckEvidence, stillHolds } from "../check/run/evidence.js";

import type { Reviewing } from "./reviewing.js";
import { reviewEvidence } from "./standing.js";
import type { StoredReview } from "./stored.js";

/** What the check of the candidate came to: its evidence, or a report of what is wrong. */
export interface Checked {
  readonly state: "checked";
  readonly evidence?: CheckEvidence | undefined;
  readonly report?: CheckReport;
}

export type Unchecked =
  | { readonly state: "busy" }
  /** Nothing is known of the candidate, for a reason if there is one to tell. Another look checks it again. */
  | { readonly state: "unavailable"; readonly reason?: CheckFailure };

/** The evidence that the review has. For one that is not finished it counts only for as long as it holds. */
export async function keptEvidence(
  reviewing: Pick<Reviewing, "reads" | "rules">,
  stored: StoredReview,
): Promise<CheckEvidence | undefined> {
  if (stored.validationId === null) {
    return undefined;
  }
  const evidence = await reviewEvidence(reviewing, stored, stored.validationId);
  if (stored.finished) {
    return evidence;
  }
  const context = await reviewing.rules.contextOf(reviewing.reads, { kind: "review" });
  return stillHolds(evidence, context, stored.now) ? evidence : undefined;
}

/** Keep the evidence of a check for the next look, unless the review has it or got any other since it was read. */
export async function keepEvidence({ decide }: Reviewing, stored: StoredReview, evidence: CheckEvidence | undefined) {
  const validationId = evidence?.subject.attemptId;
  if (validationId === undefined || validationId === stored.validationId) {
    return;
  }
  await decide(async ({ db }) => {
    await lockHeads(db);
    await keepValidation(db, stored.id, stored.validationId, validationId);
  });
}

/** Have the candidate checked, and answer why there is no result if there is none. */
export async function checkedNow(reviewing: Reviewing, stored: StoredReview, signal: AbortSignal) {
  const { actor, snapshotId, contextId } = stored;
  const result = await reviewing.checks.check({ actor, snapshotId, scope: { kind: "review" } }, signal);
  switch (result.state) {
    case "checked": {
      const { report, validation } = result;
      const checked: Checked = validation
        ? { state: "checked", evidence: await reviewEvidence(reviewing, stored, validation.validationId) }
        : { state: "checked", report };
      return checked;
    }
    case "refused":
      return { state: "refused", reason: "unauthorized" } as const;
    case "stale": {
      // Its time ran out or nobody waited for it, unless the context is another.
      const context = await reviewing.rules.contextOf(reviewing.reads, { kind: "review" });
      return contextIdOf(context) === contextId
        ? ({ state: "unavailable" } as const)
        : ({ state: "conflict", reason: "context" } as const);
    }
    case "expired":
      return { state: "unavailable" } as const;
    default:
      return result;
  }
}
