import { setTimeout } from "node:timers/promises";

import { codes, QuasitError } from "@quasit/core";

import type { Transaction } from "../../durable/admission/transaction.js";
import { UnknownCommitError } from "../../store/lock/decision.js";
import { decideAttempt, type Deciding, type PollTarget } from "../../store/polls/decide.js";
import { requestStop } from "../../store/polls/stop.js";
import { databaseNow } from "../../store/saved/operations/live.js";
import type { Availability } from "../../triggers/progress/outcome.js";
import { prepareStart } from "../start/prepare.js";
import { slotOf } from "../start/slot.js";

import { originOf, type Poll, type SourceEnd } from "./poll.js";

/** How long a target that is being installed is waited for. */
const patienceMs = 30_000;
/** How long a decision fails before that is told. */
const toldAfterMs = 30_000;
const shortestPauseMs = 500;
const longestPauseMs = 30_000;

/** A target that gets nothing. The stores end a poll as superseded whose target does not open in time. */
const withoutRun = (availability: Availability) => ({
  available: () => Promise.resolve(availability),
  enqueue: () => Promise.reject(new QuasitError(codes.internal, "A poll without items starts no run")),
});

/** Do all that takes time for the run of these items, and answer how a transaction queues it. */
async function targetOf(poll: Poll, { result, leases: claims, isSuperseded }: SourceEnd, waitUntil: number) {
  const { host, request, runId } = poll;
  if (isSuperseded || result.kind !== "returned" || result.items.length === 0) {
    const target = withoutRun(isSuperseded ? { kind: "closed", waitUntil: 0 } : { kind: "open" });
    return () => target;
  }
  const { automationId, actor } = request;
  const { items } = result;
  const prepared = await prepareStart(host, runId, {
    ...{ kind: "poll", automationId, items, claims },
    origin: originOf(poll),
    ...(actor !== undefined && { actor }),
  });
  return (transaction: Transaction): Omit<PollTarget, "runId"> => slotOf(transaction, host, prepared, waitUntil);
}

/** Decide the poll by this end of its source, if it can be decided now. One that is to stop is recorded as such. */
async function decideOnce(poll: Poll, end: SourceEnd, settled: boolean, waitUntil: number): Promise<Deciding> {
  const { host, owner, runId, stopping, automation } = poll;
  await automation.ahead();
  const target = await targetOf(poll, end, waitUntil);
  const result = end.isSuperseded ? ({ kind: "returned", items: [] } as const) : end.result;
  return host.transact(async transaction => {
    const { db } = transaction;
    if (stopping.aborted) {
      await requestStop(db, owner.id);
    }
    const joining = { present: automation.present, target: { runId, ...target(transaction) } };
    return decideAttempt(db, { owner, result, settled }, joining);
  });
}

/** Decide a poll whose source has failed, while something of it may go on. Nothing if it cannot be decided yet. */
export async function decideFailure({ stopping, ...poll }: Poll, end: SourceEnd) {
  if (end.result.kind !== "failed" || end.isSuperseded || stopping.aborted) {
    return undefined;
  }
  // If this is not stored, what comes once the source has settled is.
  const deciding = await decideOnce({ stopping, ...poll }, end, false, 0).catch(() => undefined);
  return deciding?.state === "decided" ? deciding : undefined;
}

/**
 * Wait before the next try, for a twentieth of the time since which they fail. A stop ends that, and has every later
 * pause be the shortest, since a close waits for the poll. Rejects once the host is over.
 */
async function pause({ host: { over }, stopping }: Poll, failsForMs: number) {
  const { aborted: isStopped } = stopping;
  const pauseMs = isStopped ? shortestPauseMs : Math.min(Math.max(failsForMs / 20, shortestPauseMs), longestPauseMs);
  const signal = isStopped ? over : AbortSignal.any([over, stopping]);
  await setTimeout(pauseMs, undefined, { signal }).catch(() => undefined);
  over.throwIfAborted();
}

/**
 * Decide a poll whose source has settled. A target that is being installed is asked for again, and so is anything that
 * fails, for as long as it does: the automation is not free before its poll is decided. `tell` gets what it fails with
 * at each try after the first half minute. Nothing is tried again once the host is over, nor after an
 * `UnknownCommitError`, since the lock is lost with it.
 */
export async function decideSettled(poll: Poll, end: SourceEnd, tell: (error: unknown) => void) {
  const { over, reads } = poll.host;
  let waitUntil: number | undefined;
  let failsSince: number | undefined;
  for (;;) {
    try {
      waitUntil ??= (await databaseNow(reads)) + patienceMs;
      const deciding = await decideOnce(poll, end, true, waitUntil);
      if (deciding.state !== "pending") {
        return deciding;
      }
      failsSince = undefined;
    } catch (error) {
      if (error instanceof UnknownCommitError || over.aborted) {
        throw error;
      }
      failsSince ??= performance.now();
      if (performance.now() - failsSince >= toldAfterMs) {
        tell(error);
      }
    }
    await pause(poll, failsSince === undefined ? 0 : performance.now() - failsSince);
  }
}
