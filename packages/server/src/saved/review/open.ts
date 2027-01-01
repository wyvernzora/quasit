import { codes, QuasitError } from "@quasit/core";

import type { Queryable } from "../../store/queryable.js";
import { readHeads, type WorkspaceHeads } from "../../store/saved/draft/heads.js";
import {
  finishCommand,
  type SentCommand,
  type SettledCommand,
  startCommand,
} from "../../store/saved/receipts/store.js";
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
import { decodeOpened, encodeOpened, openedOf, type OpeningOutcome } from "./opened.js";
import { lookUp, type Reviewing } from "./reviewing.js";
import type { ReviewSelection } from "./stored.js";

/** How long a review is kept, if the evidence that it is finished with holds for as long. */
const lifetimeMs = 60 * 60_000;

type Refusal = Extract<OpeningOutcome, { state: "refused" }>["reason"];

/** What the candidate is, and which draft or which activation it is taken from. */
type Candidate = Pick<ReviewSelection, "snapshotId" | "draftSeq" | "targetId">;

/**
 * What the receipts say, and what came of the review since. The heads are read last, so that they are never of before the
 * activation that is told with them.
 */
export async function settledOutcome(
  session: Queryable,
  { requestId, principal }: Omit<SentCommand, "restoreEpoch">,
  found: SettledCommand | { readonly status: "unauthorized" },
): Promise<OpeningOutcome> {
  if (found.status === "pending") {
    return { state: "pending", requestId, heads: await readHeads(session) };
  }
  if (found.status !== "finished") {
    return { state: "refused", requestId, reason: found.status };
  }
  const result = decodeOpened(found.result);
  const review = await readReview(session, result.reviewId, principal);
  const activationId = review?.activationId ?? null;
  const isOpen = review !== undefined && activationId === null;
  return { state: "completed", requestId, result, isOpen, activationId, heads: await readHeads(session) };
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

/** The context of a check of all tasks beside the settings that are live, by the digest that is stored with them. */
export async function liveContext(session: Queryable, { rules }: Pick<Reviewing, "rules">, live: ActivatedCode) {
  const context = await rules.contextOf(session, { kind: "review" });
  if (context.settings.id !== live.settingsId || context.settings.digest !== live.settingsDigest) {
    throw new QuasitError(codes.internal, "The context of a review is not of the settings that are live");
  }
  return context;
}

export async function requireLive(session: Queryable, { liveId }: Pick<WorkspaceHeads, "liveId">) {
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
    ...{ settingsId: live.settingsId, contextId: contextIdOf(await liveContext(session, reviewing, live)) },
    caseIds: request.caseIds,
  };
}

async function open(session: Queryable, reviewing: Reviewing, command: ReviewCommand): Promise<OpeningOutcome> {
  const found = await lookUp(session, reviewing, command);
  if (found.status !== "unseen") {
    return settledOutcome(session, command.receipt, found);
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
    return settledOutcome(session, receipt, started);
  }
  await removeExpiredReviews(session);
  const result = openedOf(selection, await insertReview(session, selection, lifetimeMs));
  await finishCommand(session, receipt, encodeOpened(result));
  return { state: "completed", requestId, result, isOpen: true, activationId: null, heads };
}

/**
 * Freeze what is to be reviewed, in one decision with the receipt: the draft as it is now, or what an earlier
 * activation made live, beside what is live. The snapshot is kept until the review is over, whatever is saved meanwhile.
 * However often the command is sent, it opens one review of one candidate.
 */
export const openReview = (reviewing: Reviewing, command: ReviewCommand): Promise<OpeningOutcome> =>
  reviewing.decide(({ db }) => open(db, reviewing, command));
