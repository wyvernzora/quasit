import type { Queryable } from "../../store/queryable.js";
import type { WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { stampKeys } from "../../store/saved/draft/stamps.js";
import type { Command, SettledCommand } from "../../store/saved/receipts/store.js";
import { readReview } from "../../store/saved/reviews/store.js";
import type { Conflict } from "../review/basis.js";
import { decodeBasis, type ReviewBasis, reviewOf } from "../review/form.js";
import { type Lookup, lookUp, type Reviewing } from "../review/reviewing.js";
import { conflictOf, reviewEvidence, type ReviewProof } from "../review/standing.js";
import type { StoredReview } from "../review/stored.js";

import type { PublicationCommand } from "./command.js";
import { decodePublication, type PublicationResult } from "./result.js";

/** What reviewed code is made live with. It can check and execute nothing. */
export type Publishing = Pick<Reviewing, "reads" | "receiptKey" | "rules" | "mayPublish">;

/** What a finished review rests on, as it was read before the decision. */
export interface ReadBasis {
  readonly reviewId: string;
  readonly basis: ReviewBasis;
  readonly proof: ReviewProof;
}

/** Exactly what may become live now, while the decision holds the workspace. Nothing of it is written yet. */
export interface ReadySelection {
  readonly state: "ready";
  readonly heads: WorkspaceHeads;
  readonly receipt: Command;
  /** Its snapshot and its settings, and not what the draft is by now. */
  readonly review: StoredReview;
  readonly read: ReadBasis;
}

export type PublicationOutcome =
  /** The heads are as they are now, among them the draft, which a publication leaves as it is. */
  | {
      readonly state: "completed";
      readonly requestId: string;
      readonly result: PublicationResult;
      readonly heads: WorkspaceHeads;
    }
  /** The review does not allow this, or no longer does. Only a new one helps, or to accept what it requires. */
  | {
      readonly state: "conflict";
      readonly requestId: string;
      readonly reason: Conflict;
      readonly heads: WorkspaceHeads;
    }
  | { readonly state: "pending"; readonly requestId: string; readonly heads: WorkspaceHeads }
  | {
      readonly state: "refused";
      readonly requestId: string;
      readonly reason:
        | "unauthorized"
        | Exclude<SettledCommand["status"], "pending" | "finished">
        /** There never was the review, it is over, or it is another actor's. */
        | "not_found"
        | "unfinished";
    };

/** Read what the review rests on, which never changes once it is there. Nothing if it is not. */
export async function readBasis(
  { reads }: Pick<Publishing, "reads">,
  { request, receipt }: PublicationCommand,
): Promise<ReadBasis | undefined> {
  const stored = await readReview(reads, request.reviewId, receipt.principal);
  const basis = stored && decodeBasis(stored);
  if (!basis || !stored.finished) {
    return undefined;
  }
  const evidence = await reviewEvidence({ reads }, stored, stored.finished.validationId);
  return { reviewId: stored.id, basis, proof: { evidence, keys: stampKeys(basis.protected ?? []) } };
}

/** What is decided about the command already, whatever became of it. */
export function settledOutcome(requestId: string, found: Exclude<Lookup, { status: "unseen" }>): PublicationOutcome {
  if (found.status === "pending") {
    return { state: "pending", requestId, heads: found.heads };
  }
  return found.status === "finished"
    ? { state: "completed", requestId, result: decodePublication(found.result), heads: found.heads }
    : { state: "refused", requestId, reason: found.status };
}

/** Whether `read` is of this review and of the check that finished it. */
const isOf = ({ finished, id }: StoredReview, { reviewId, proof }: ReadBasis) =>
  reviewId === id && proof.evidence.subject.attemptId === finished?.validationId;

/**
 * Lock the workspace, and answer what is already decided about the command, or else exactly what it makes live. The
 * receipt is asked for first, since what the command did itself is a conflict with the review that it went by. `read`
 * is from before the decision, and what was read of anything else counts as nothing. Nothing is checked, executed or
 * written.
 */
export async function selectReviewed(
  session: Queryable,
  publishing: Publishing,
  command: PublicationCommand,
  read: ReadBasis | undefined,
): Promise<ReadySelection | PublicationOutcome> {
  const found = await lookUp(session, publishing, command);
  const { request } = command;
  const { requestId } = request;
  if (found.status !== "unseen") {
    return settledOutcome(requestId, found);
  }
  const { heads, receipt } = found;
  const stored = await readReview(session, request.reviewId, receipt.principal);
  if (!stored) {
    return { state: "refused", requestId, reason: "not_found" };
  }
  if (!read || !isOf(stored, read)) {
    return { state: "refused", requestId, reason: "unfinished" };
  }
  const target = request.operation === "rollback" ? request.targetId : null;
  const reason = await conflictOf(session, publishing, heads, {
    ...{ stored, review: reviewOf(stored, read.basis), proof: read.proof },
    asked: { operation: request.operation, actor: receipt.principal, target },
  });
  return reason
    ? { state: "conflict", requestId, reason, heads }
    : { state: "ready", heads, receipt, review: stored, read };
}
