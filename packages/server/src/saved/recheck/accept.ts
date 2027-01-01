import { isDeepStrictEqual } from "node:util";

import type { Queryable } from "../../store/queryable.js";
import { type PublishedCheck, publishedCheck } from "../../store/saved/admitted/basis.js";
import { MissingRecords } from "../../store/saved/draft/contents.js";
import { lockHeads, readHeads, type WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { type ActivatedPair, databaseNow } from "../../store/saved/operations/live.js";
import { acceptCheck } from "../../store/saved/recheck/store.js";
import type { ActivatedCode } from "../../store/saved/reviews/store.js";
import { type MemberRows, memberRows } from "../../store/saved/validation/membership.js";
import { wasChecked } from "../admit/terms.js";
import { type CheckEvidence, stillHolds } from "../check/run/evidence.js";
import type { SelectionResult } from "../check/selection/checks.js";
import { productsDigest } from "../identity/digest.js";
import { liveContext, requireLive } from "../review/open.js";
import type { Reviewing } from "../review/reviewing.js";
import { reviewEvidence } from "../review/standing.js";

import { coveringCheck } from "./covering.js";
import { evidenceRefusals, type RecheckRefusal, reportRefusals } from "./refusal.js";

/** What live code is checked again with. */
export interface Rechecking extends Pick<Reviewing, "decide" | "reads" | "rules" | "checks"> {
  /** Whom `rules` let have a selection checked. No person asks for this check, and nothing stored names one for it. */
  readonly actor: string;
}

export type RecheckOutcome =
  /** Runs can rest on this check, which was accepted now or before. */
  | { readonly state: "accepted"; readonly validationId: string }
  /** Every live task is prepared to what the publication was checked with, or nothing was ever published. */
  | { readonly state: "unneeded" }
  /** What the check was made for is not so any more. Whoever asks again gets a check of what is so then. */
  | { readonly state: "changed" }
  /** Nothing was accepted. Some of it passes by itself, as `busy` does, and some needs an author. */
  | { readonly state: "refused"; readonly refusals: readonly RecheckRefusal[] };

/** What is live, and the publication that made its code so. */
interface LiveCode {
  readonly installationId: string;
  readonly restoreEpoch: string;
  readonly live: ActivatedPair & ActivatedCode;
  readonly published: PublishedCheck;
}

const changed = { state: "changed" } as const;

/** Nothing if nothing was ever published. */
async function liveCode(db: Queryable, heads: WorkspaceHeads): Promise<LiveCode | undefined> {
  const live = { activationId: heads.liveId, ...(await requireLive(db, heads)) };
  const published = await publishedCheck(db, live);
  const { installationId, restoreEpoch } = heads;
  return published && { installationId, restoreEpoch, live, published };
}

/** What no result of a check comes to. It concerns the tasks that are not prepared as they were for the publication. */
async function unchecked(
  reads: Queryable,
  { live, published }: LiveCode,
  tasks: MemberRows["tasks"],
  result: Exclude<SelectionResult, { readonly state: "checked" }>,
): Promise<RecheckOutcome> {
  const reason = result.state === "busy" ? "busy" : "reason" in result ? result.reason : undefined;
  if (result.state === "stale" || result.state === "expired" || reason === "context_changed") {
    return changed;
  }
  const { subject } = await reviewEvidence({ reads }, live, published.validationId);
  const concerned = tasks.filter(task => !wasChecked(subject.tasks, task));
  return {
    state: "refused",
    refusals: concerned.map(({ id }) => ({ code: reason ?? "check_failed", taskId: id })),
  };
}

/**
 * Accept the evidence if all that it was made for is still so, in one short decision. Nothing is checked, prepared or
 * read of any content here. The clock is read last, so no wait for the lock makes evidence look younger than it is.
 */
async function accept(
  session: Queryable,
  rechecking: Pick<Rechecking, "rules">,
  seen: LiveCode,
  evidence: CheckEvidence,
): Promise<RecheckOutcome> {
  const { live, published } = seen;
  if (!isDeepStrictEqual(await liveCode(session, await lockHeads(session)), seen)) {
    return changed;
  }
  const context = await liveContext(session, rechecking, live);
  const members = await memberRows(session, live.snapshotId);
  const digest = productsDigest(evidence.subject.tasks);
  const isPreparedSo = members !== undefined && productsDigest(members.tasks) === digest;
  if (!isPreparedSo || !stillHolds(evidence, context, await databaseNow(session))) {
    return changed;
  }
  const check = { validationId: evidence.subject.attemptId, productsDigest: digest };
  return { state: "accepted", validationId: await acceptCheck(session, published.activationId, check) };
}

/** Have all of what is live checked, and accept what that proves unless a person has to. */
async function checkLive(
  rechecking: Rechecking,
  seen: LiveCode,
  members: MemberRows,
  signal: AbortSignal,
): Promise<RecheckOutcome> {
  const { reads, checks, actor, decide } = rechecking;
  const { live } = seen;
  const result = await checks.check({ actor, snapshotId: live.snapshotId, scope: { kind: "review" } }, signal);
  if (result.state !== "checked") {
    return unchecked(reads, seen, members.tasks, result);
  }
  if (!result.validation) {
    return { state: "refused", refusals: reportRefusals(result.report, members.cases) };
  }
  const evidence = await reviewEvidence(rechecking, live, result.validation.validationId);
  const refusals = await evidenceRefusals(reads, seen, evidence);
  return refusals.length > 0
    ? { state: "refused", refusals }
    : decide(({ db }) => accept(db, rechecking, seen, evidence));
}

/**
 * Have live code checked again once the server prepares its tasks otherwise, and accept the check for the publication
 * that made the code live, so that runs can go on without another one.
 *
 * When `signal` aborts during the check it rejects as `cancelled`, and the check goes on. If the answer of the commit
 * was lost it rejects as any decision does, and the next call tells what was accepted.
 */
export async function recheckLive(rechecking: Rechecking, signal: AbortSignal): Promise<RecheckOutcome> {
  const { reads } = rechecking;
  const seen = await liveCode(reads, await readHeads(reads));
  if (!seen) {
    return { state: "unneeded" };
  }
  const { live, published } = seen;
  const members = await memberRows(reads, live.snapshotId);
  if (!members) {
    throw new MissingRecords();
  }
  const covering = (await coveringCheck(reads, live, members.tasks))?.subject.attemptId;
  if (covering === undefined) {
    return checkLive(rechecking, seen, members, signal);
  }
  return covering === published.validationId ? { state: "unneeded" } : { state: "accepted", validationId: covering };
}
