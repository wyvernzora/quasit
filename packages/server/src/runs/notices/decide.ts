import type { Transaction } from "../../durable/admission/transaction.js";
import type { Blocker } from "../../saved/activate/effect/reach.js";
import { type NoticeDecision, readNotice, storeDecision, type StoredNotice } from "../../store/notices/decided.js";
import type { FailureKey } from "../../store/notices/events.js";
import type { Suppression } from "../../store/notices/schema.js";
import { lockHeads } from "../../store/saved/draft/heads.js";
import type { ActivatedPair } from "../../store/saved/operations/live.js";
import type { Notice } from "../failure-notifier.js";

import { handlerBlockers, type Live, type LiveReads, readLive } from "./handler.js";
import { noticeOf, notificationIdOf } from "./notice.js";

/** The run that is to tell of a failure. Its origin is `failure`, and it takes the place of no run of a workflow. */
export interface Notification {
  readonly runId: string;
  /** The failure task. */
  readonly taskId: string;
  /** All of the run's input. */
  readonly notice: Notice;
  /** What the run is admitted by. */
  readonly live: ActivatedPair;
}

/**
 * Queue the run under its ID and answer nothing, or say what blocks it by now. The transaction holds the workspace, and
 * the activation that the run was prepared for is live. Blockers roll all of it back, as does whatever rejects.
 */
export type Admit = (transaction: Transaction) => Promise<readonly Blocker[]>;

export type Preparation = { readonly admit: Admit } | { readonly blockers: readonly Blocker[] };

/** What the notice of a failure is decided with. */
export interface Deciding extends LiveReads {
  /** `inTransaction`, on the session that holds the server's lock. */
  readonly transact: <Result>(work: (transaction: Transaction) => Promise<Result>) => Promise<Result>;
  /** All that takes time. It is called outside a transaction, and again if something else becomes live meanwhile. */
  readonly prepare: (notification: Notification) => Promise<Preparation>;
}

export type Decided =
  | { readonly state: "decided"; readonly decision: NoticeDecision }
  /** Nothing was written. The blockers are what an operator can repair. There are none if what is live kept changing. */
  | { readonly state: "pending"; readonly blockers: readonly Blocker[] }
  | { readonly state: "unknown" };

/** How often a notice is prepared before it is left for another time, since what is live changed each time. */
const maxPreparations = 3;

/** What is to be done about a pending failure under what is live. */
type Plan =
  | { readonly suppression: Suppression }
  | { readonly blockers: readonly Blocker[] }
  | { readonly runId: string; readonly admit: Admit };

/** Rolls the transaction back, since a run that was queued without a decision would keep its ID from every later one. */
class BlockedError extends Error {
  override name = "BlockedError";

  constructor(readonly blockers: readonly Blocker[]) {
    super("The run that tells of a failure is blocked");
  }
}

/** What is stored of the failure, if that is the end of it. */
function settledBy(stored: StoredNotice | undefined): Decided | undefined {
  if (!stored) {
    return { state: "unknown" };
  }
  return stored.decision && { state: "decided", decision: stored.decision };
}

async function planOf(deciding: Deciding, { failure, isNotification }: StoredNotice, live: Live): Promise<Plan> {
  const { failureTaskId: taskId } = live.settings.server;
  if (isNotification) {
    return { suppression: "notification" };
  }
  if (taskId === null) {
    return { suppression: "disabled" };
  }
  if ("failedTaskId" in failure && failure.failedTaskId === taskId) {
    return { suppression: "failure_task" };
  }
  const notice = noticeOf(failure);
  const blockers = await handlerBlockers(deciding, live, taskId, notice);
  if (blockers.length > 0) {
    return { blockers };
  }
  const runId = notificationIdOf(failure);
  const prepared = await deciding.prepare({ runId, taskId, notice, live: live.activation });
  return "blockers" in prepared ? prepared : { runId, admit: prepared.admit };
}

/**
 * Carry out the plan, unless the failure is decided. Undefined, and nothing is written, if another activation is live
 * than the plan was made for.
 */
function carryOut(
  { transact }: Deciding,
  key: FailureKey,
  plan: Exclude<Plan, { blockers: unknown }>,
  planned: string,
) {
  return transact(async (transaction): Promise<Decided | undefined> => {
    const { db } = transaction;
    const { liveId: activationId } = await lockHeads(db);
    const settled = settledBy(await readNotice(db, key));
    if (settled || activationId !== planned) {
      return settled;
    }
    if ("suppression" in plan) {
      return { state: "decided", decision: await storeDecision(db, key, { disposition: "suppressed", ...plan }) };
    }
    const { runId, admit } = plan;
    const blockers = await admit(transaction);
    if (blockers.length > 0) {
      throw new BlockedError(blockers);
    }
    const decision = await storeDecision(db, key, { disposition: "admitted", activationId, runId });
    return { state: "decided", decision };
  });
}

/** Decide the notice under what is live now. Undefined if something else became live before that was stored. */
async function decideUnderLive(deciding: Deciding, key: FailureKey): Promise<Decided | undefined> {
  const stored = await readNotice(deciding.reads, key);
  const settled = settledBy(stored);
  if (!stored || settled) {
    return settled;
  }
  const live = await readLive(deciding);
  const plan = await planOf(deciding, stored, live);
  if ("blockers" in plan) {
    return { state: "pending", ...plan };
  }
  try {
    return await carryOut(deciding, key, plan, live.activation.activationId);
  } catch (error) {
    if (error instanceof BlockedError) {
      return { state: "pending", blockers: error.blockers };
    }
    throw error;
  }
}

/**
 * Decide, once, whether a run of the failure task tells of a failure, and queue that run in the transaction that stores
 * the decision. Whoever asks again, also after a commit that nobody knows the end of, is answered what was decided: no
 * other run ever tells of the failure, whatever comes of the first.
 *
 * An `UnknownCommitError` comes out as it is, and the lock is lost with it. Whatever else rejects has changed nothing.
 */
export async function decideNotice(deciding: Deciding, key: FailureKey): Promise<Decided> {
  for (let prepared = 0; prepared < maxPreparations; prepared += 1) {
    const decided = await decideUnderLive(deciding, key);
    if (decided) {
      return decided;
    }
  }
  return { state: "pending", blockers: [] };
}
