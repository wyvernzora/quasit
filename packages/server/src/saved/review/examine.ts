import { createHash } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import { MissingRecords } from "../../store/saved/draft/contents.js";
import { readReview } from "../../store/saved/reviews/store.js";
import { protectedIdentities } from "../changes/protected.js";
import { CheckRefusal } from "../check/read/refusal.js";
import type { CheckReport } from "../check/result.js";
import type { CheckEvidence, OutstandingEdge } from "../check/run/evidence.js";

import type { Conflict } from "./basis.js";
import { passedCases, type SelectedCase, selectedCases } from "./cases.js";
import {
  type ComparedMembers,
  comparedMembers,
  type ReviewedChanges,
  reviewedChanges,
  reviewReads,
} from "./changes.js";
import { type Checked, checkedNow, keepEvidence, keptEvidence, type Unchecked } from "./checked.js";
import { finish } from "./finish.js";
import { decodeBasis, type ReviewBasis } from "./form.js";
import { openedOf, type OpenedReview } from "./opened.js";
import type { Reviewing } from "./reviewing.js";
import { conflictSeen } from "./standing.js";
import type { StoredReview } from "./stored.js";
import { judgeAutomations, type ReviewedAutomations } from "./automations.js";

/** Which review, and who looks at it. Nobody but its actor is told that there is one. */
export interface ReviewReference {
  readonly reviewId: string;
  readonly actor: string;
}

/** Something that nobody could find out, and that the actor has to accept by its ID. */
export interface RequiredItem extends OutstandingEdge {
  readonly id: string;
}

/** All that there is to decide on, for its actor to read. */
export interface ReviewView {
  readonly review: OpenedReview;
  readonly changes: ReviewedChanges;
  readonly cases: readonly SelectedCase[];
  /** What `broken` names stops the review, and nobody can accept it. `blocked` is what was so before, which does not. */
  readonly automations: ReviewedAutomations;
  /** What the actor has to accept before the candidate can become live, and what of it they did. */
  readonly required: readonly RequiredItem[];
  readonly acknowledged: readonly string[];
}

/** The review did what it was for. Nothing of it can be decided any more. */
export interface UsedReview {
  readonly state: "activated";
  readonly activationId: string;
}

export type Examination =
  /** It can be published, once everything that is required is acknowledged. */
  | { readonly state: "finished"; readonly view: ReviewView }
  /**
   * Something in the report or in the view stands against the candidate. It can be looked at again. There is a report
   * only where the check found something wrong, since `required` says all that one without a finding does.
   */
  | { readonly state: "unfinished"; readonly view: ReviewView; readonly report?: CheckReport }
  /** What the review rests on is no longer so. Only a new one helps. */
  | { readonly state: "conflict"; readonly reason: Conflict }
  | { readonly state: "refused"; readonly reason: "unauthorized" | "not_found" }
  | UsedReview
  | Unchecked;

/** The ID is of all that the item says, so to accept one is to accept nothing that reads otherwise. */
export const requiredItems = ({ outstanding }: CheckEvidence): RequiredItem[] =>
  outstanding.map(edge => {
    const { taskId, alias, connection, tool, contract, basis } = edge;
    const text = JSON.stringify(["quasit review item 1", taskId, alias, connection, tool, contract, basis]);
    return { ...edge, id: createHash("sha256").update(text).digest("hex") };
  });

const refused = (reason: "unauthorized" | "not_found") => ({ state: "refused", reason }) as const;

/** What the review rests on. None of it depends on how its check or its cases end. */
function restedOn(stored: StoredReview, changes: ReviewedChanges, { live, candidate }: ComparedMembers) {
  const basis = decodeBasis(stored);
  if (basis) {
    return { protected: basis.protected };
  }
  const reads = reviewReads(changes, { candidate }, stored.caseIds);
  return { protected: stored.operation === "rollback" ? null : protectedIdentities(live, candidate, reads) };
}

/** What is shown beside the changes. Nothing once the context is another. */
async function viewOf(
  reviewing: Reviewing,
  stored: StoredReview,
  { candidate }: ComparedMembers,
  evidence: CheckEvidence | undefined,
): Promise<Omit<ReviewView, "changes"> | undefined> {
  const judged = await judgeAutomations(reviewing, stored);
  if (!judged) {
    return undefined;
  }
  const ran = decodeBasis(stored)?.cases.map((one): SelectedCase => ({ ...one, outcome: "passed" }));
  return {
    review: openedOf(stored, stored.expiresAt),
    cases: ran ?? (await selectedCases(reviewing, stored, candidate)),
    automations: judged.automations,
    required: evidence ? requiredItems(evidence) : [],
    acknowledged: stored.acknowledged,
  };
}

/** Whether anything but the report stands against the candidate. */
const isStopped = ({ cases, automations }: ReviewView) =>
  automations.broken.length > 0 || cases.some(({ outcome }) => outcome !== "passed");

/** Finish an open review if nothing stands against its candidate, and else keep what its check has proven. */
async function settle(
  reviewing: Reviewing,
  stored: StoredReview,
  { evidence, report }: Checked,
  { view, rested }: { readonly view: ReviewView; readonly rested: Pick<ReviewBasis, "protected"> },
): Promise<Examination> {
  if (!evidence || isStopped(view)) {
    await keepEvidence(reviewing, stored, evidence);
    return { state: "unfinished", view, ...(report && { report }) };
  }
  const basis = {
    ...{ protected: rested.protected, cases: passedCases(view.cases), required: view.required.map(({ id }) => id) },
    blocked: view.automations.blocked.map(({ automationId }) => automationId),
  };
  const outcome = await finish(reviewing, stored, { evidence, basis });
  switch (outcome.state) {
    case "finished":
      return { state: "finished", view: { ...view, review: { ...view.review, expiresAt: outcome.expiresAt } } };
    case "finished before":
      // By another call, so the caller finds another review than it began with.
      return { state: "unfinished", view };
    default:
      return outcome;
  }
}

async function examine(reviewing: Reviewing, stored: StoredReview, signal: AbortSignal): Promise<Examination> {
  const members = await comparedMembers(reviewing, stored);
  if (!members) {
    return refused("unauthorized");
  }
  const changes = await reviewedChanges(reviewing.reads, members, stored.caseIds);
  const rested = restedOn(stored, changes, members);
  const kept = await keptEvidence(reviewing, stored);
  // Before anything is checked, since no check helps a review that something contradicts.
  const reason = await conflictSeen(reviewing, stored, rested, kept);
  if (reason) {
    return { state: "conflict", reason };
  }
  const checked = kept ? ({ state: "checked", evidence: kept } as const) : await checkedNow(reviewing, stored, signal);
  if (checked.state !== "checked") {
    return checked;
  }
  const shown = await viewOf(reviewing, stored, members, checked.evidence);
  if (!shown) {
    return { state: "conflict", reason: "context" };
  }
  const view = { ...shown, changes };
  return stored.finished ? { state: "finished", view } : settle(reviewing, stored, checked, { view, rested });
}

/** What a failure to look at the candidate says of it. Any other is thrown again. */
function failure(error: unknown): Examination {
  if (error instanceof CheckRefusal) {
    return { state: "unavailable", reason: error.reason };
  }
  if (error instanceof MissingRecords) {
    return { state: "unavailable", reason: "damaged_record" };
  }
  if (error instanceof QuasitError && error.code === codes.limit) {
    return { state: "unavailable", reason: "selection_too_large" };
  }
  throw error;
}

/**
 * Have the candidate of an open review checked, whatever the draft is by now, and say what it would change. If nothing
 * stands against it, the review is finished with exactly that. Once a check found nothing wrong, and for as long as
 * that holds, nothing is checked for the review again. Nothing is ever executed. When `signal` aborts during a check it
 * rejects as `cancelled`, and the check goes on.
 *
 * This is a look: but for finishing the review it decides nothing, and what it answers can be otherwise at once.
 */
export async function examineReview(
  reviewing: Reviewing,
  reference: ReviewReference,
  signal: AbortSignal,
): Promise<Examination> {
  const { reviewId, actor } = reference;
  if (!(await reviewing.mayPublish(reviewing.reads, actor))) {
    return refused("unauthorized");
  }
  const stored = await readReview(reviewing.reads, reviewId, actor);
  if (!stored) {
    return refused("not_found");
  }
  if (stored.activationId !== null) {
    return { state: "activated", activationId: stored.activationId };
  }
  const examined = await examine(reviewing, stored, signal).catch(failure);
  if (examined.state === "finished") {
    return examined;
  }
  // Meanwhile it can have been finished, used or over, none of which happens twice.
  const present = await readReview(reviewing.reads, reviewId, actor);
  const isSame = present?.activationId === null && Boolean(present.finished) === Boolean(stored.finished);
  return isSame ? examined : examineReview(reviewing, reference, signal);
}
