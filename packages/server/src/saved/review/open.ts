import { codes, QuasitError } from "@quasit/core";

import type { Queryable } from "../../store/queryable.js";
import type { WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { finishCommand, startCommand } from "../../store/saved/receipts/store.js";
import {
  activatedCode,
  type ActivatedCode,
  candidateMembers,
  insertReview,
  readReview,
  removeExpiredReviews,
} from "../../store/saved/reviews/store.js";
import { contextIdOf } from "../check/context.js";

import type { ReviewCommand, ReviewRequest } from "./command.js";
import { decodeOpened, encodeOpened, type OpenedReview, type OpeningOutcome } from "./opened.js";
import { type Lookup, lookUp, type Reviewing } from "./reviewing.js";
import type { ReviewSelection } from "./stored.js";

/** How long a review is kept, if the evidence that it is finished with holds for as long. */
const lifetimeMs = 60 * 60_000;

type Refusal = Extract<OpeningOutcome, { state: "refused" }>["reason"];

/** What the candidate is, and which draft or which activation it is taken from. */
type Candidate = Pick<ReviewSelection, "snapshotId" | "draftSeq" | "targetId">;

async function settledOutcome(
  session: Queryable,
  { receipt: { requestId, principal } }: ReviewCommand,
  found: Exclude<Lookup, { status: "unseen" }>,
): Promise<OpeningOutcome> {
  if (found.status === "pending") {
    return { state: "pending", requestId };
  }
  if (found.status !== "finished") {
    return { state: "refused", requestId, reason: found.status };
  }
  const result = decodeOpened(found.result);
  const isOpen = (await readReview(session, result.reviewId, principal)) !== undefined;
  return { state: "completed", requestId, result, isOpen, heads: found.heads };
}

async function candidateOf(
  session: Queryable,
  request: ReviewRequest,
  { draftId, draftSeq }: WorkspaceHeads,
): Promise<Candidate | undefined> {
  if (request.operation === "publication") {
    return { snapshotId: draftId, draftSeq, targetId: null };
  }
  const { targetId } = request;
  const target = await activatedCode(session, targetId);
  return target && { snapshotId: target.snapshotId, draftSeq: null, targetId };
}

/** Why there is nothing to review in the candidate, or nothing if there is. */
async function refusalOf(
  session: Queryable,
  { snapshotId }: Candidate,
  live: ActivatedCode,
  asked: readonly string[],
): Promise<Refusal | undefined> {
  const { membershipDigest, caseIds } = await candidateMembers(session, snapshotId, asked);
  if (membershipDigest === live.membershipDigest) {
    return "nothing_changed";
  }
  return caseIds.length < asked.length ? "unknown_case" : undefined;
}

/** The context of a check of the candidate beside the settings that are live, by the digest that is stored with them. */
async function liveContextId(session: Queryable, { rules }: Reviewing, live: ActivatedCode) {
  const context = await rules.contextOf(session, { kind: "review" });
  if (context.settings.id !== live.settingsId || context.settings.digest !== live.settingsDigest) {
    throw new QuasitError(codes.internal, "The context of a review is not of the settings that are live");
  }
  return contextIdOf(context);
}

async function requireLive(session: Queryable, { liveId }: WorkspaceHeads) {
  const live = await activatedCode(session, liveId);
  if (!live) {
    throw new QuasitError(codes.internal, "What is live is missing");
  }
  return live;
}

/** What is selected now for this command, or why nothing is. */
async function selected(
  session: Queryable,
  reviewing: Reviewing,
  { request, receipt, newId }: ReviewCommand,
  heads: WorkspaceHeads,
): Promise<ReviewSelection | Refusal> {
  const live = await requireLive(session, heads);
  const candidate = await candidateOf(session, request, heads);
  if (!candidate) {
    return "unknown_target";
  }
  const refusal = await refusalOf(session, candidate, live, request.caseIds);
  if (refusal) {
    return refusal;
  }
  const { installationId, restoreEpoch, liveId } = heads;
  return {
    ...{ id: newId, operation: request.operation, actor: receipt.principal, installationId, restoreEpoch, liveId },
    ...candidate,
    ...{ settingsId: live.settingsId, contextId: await liveContextId(session, reviewing, live) },
    caseIds: request.caseIds,
  };
}

const openedOf = (selection: ReviewSelection, expiresAt: number): OpenedReview => {
  const { id, operation, snapshotId, draftSeq, targetId, liveId, settingsId } = selection;
  return {
    ...{ reviewId: id, operation, snapshotId, draftSeq: draftSeq === null ? null : String(draftSeq) },
    ...{ targetId, liveId, settingsId, expiresAt },
  };
};

async function open(session: Queryable, reviewing: Reviewing, command: ReviewCommand): Promise<OpeningOutcome> {
  const found = await lookUp(session, reviewing, command);
  if (found.status !== "unseen") {
    return settledOutcome(session, command, found);
  }
  const { heads, receipt } = found;
  const { requestId } = receipt;
  const { draftSeq } = command.request.operation === "publication" ? command.request : {};
  if (draftSeq !== undefined && BigInt(draftSeq) !== heads.draftSeq) {
    return { state: "conflict", requestId, heads };
  }
  const selection = await selected(session, reviewing, command, heads);
  if (typeof selection === "string") {
    return { state: "refused", requestId, reason: selection };
  }
  const started = await startCommand(session, reviewing.receiptKey, receipt);
  if (started.status !== "started") {
    return settledOutcome(session, command, { ...started, heads });
  }
  await removeExpiredReviews(session);
  const result = openedOf(selection, await insertReview(session, selection, lifetimeMs));
  await finishCommand(session, receipt, encodeOpened(result));
  return { state: "completed", requestId, result, isOpen: true, heads };
}

/**
 * Freeze what is to be reviewed, in one decision with the receipt: the draft as it is now, or what an earlier
 * activation made live, beside what is live. The snapshot is kept until the review is over, whatever is saved meanwhile.
 * However often the command is sent, it opens one review of one candidate.
 */
export const openReview = (reviewing: Reviewing, command: ReviewCommand): Promise<OpeningOutcome> =>
  reviewing.decide(({ db }) => open(db, reviewing, command));
