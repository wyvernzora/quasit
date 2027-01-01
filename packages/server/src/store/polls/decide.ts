import type { PollOwner } from "../../durable/changes/owner.js";
import { safeFailure } from "../../durable/safe-failure.js";
import {
  type Availability,
  decidePoll,
  type Disposition,
  type PollFacts,
  type PollResult,
} from "../../triggers/progress/outcome.js";
import { postgresOccupancyStore } from "../occupancy/store.js";
import type { Queryable } from "../queryable.js";
import { databaseNow } from "../saved/operations/live.js";

import { applyDecision, release, type StartedRun } from "./apply.js";
import { type Attempt, type PollStatus, statusOf } from "./attempt.js";
import { readCursor } from "./cursor.js";
import { encodeCursor } from "./encoded.js";
import type { LivePoll, Present } from "./live.js";
import { type LockedPoll, lockPoll } from "./locked.js";
import { winnerOf } from "./winner.js";

/** What its owner knows of the end of a poll. */
export interface PollEnd extends Pick<PollFacts, "result" | "settled"> {
  readonly owner: PollOwner;
}

/** The run that takes what the poll returned. */
export interface PollTarget extends StartedRun {
  /**
   * Whether the run can start under what is live, but for what occupies the workflow. One that was prepared under
   * another activation answers `closed`, is prepared again and offered again. Asked about whatever the source returned,
   * also if that has no items and starts no run, and its poll too is `pending` while this answers `closed`. It may take
   * the locks that `Present` may.
   */
  readonly available: (session: Queryable, activationId: string) => Promise<Availability>;
}

export type Deciding =
  { readonly state: "decided"; readonly poll: PollStatus } | { readonly state: "pending" } | { readonly state: "lost" };

export interface Joining {
  readonly present: Present;
  readonly target: PollTarget;
}

/** A cursor that cannot be stored is a fault of the source, and no reason to leave its poll undecided. */
function storable(result: PollResult): PollResult {
  if (result.kind !== "returned" || result.cursor === undefined) {
    return result;
  }
  try {
    encodeCursor(result.cursor);
    return result;
  } catch (error) {
    return { kind: "failed", error: safeFailure(error).code };
  }
}

/** Whether the run can start now, as far as the target says and by what else occupies the workflow. */
async function availabilityOf(
  session: Queryable,
  { heads, attempt }: LockedPoll,
  { overlap }: LivePoll,
  target: PollTarget,
): Promise<Availability> {
  const available = await target.available(session, heads.liveId);
  if (available.kind === "closed") {
    return available;
  }
  const check = { overlap, now: await databaseNow(session), handingOffPollId: attempt.id };
  const blocker = await postgresOccupancyStore(session).blocker(attempt.workflowId, check);
  return blocker ? { kind: "busy" } : available;
}

/** No earlier than the reservation, so that a clock that was set back does not keep the poll from its end. */
const instantAfter = async (session: Queryable, { reservedAt }: Attempt) =>
  Math.max(await databaseNow(session), reservedAt);

async function factsOf(
  session: Queryable,
  locked: LockedPoll,
  end: PollEnd,
  { present, target }: Joining,
): Promise<PollFacts> {
  const { heads, attempt } = locked;
  const { settled } = end;
  const result = storable(end.result);
  const live = await present(session, { activationId: heads.liveId, workflowId: attempt.workflowId });
  const winner = winnerOf(locked, live, await readCursor(session, attempt));
  const isOffered = live !== undefined && winner === undefined && settled && result.kind === "returned";
  const availability = isOffered ? await availabilityOf(session, locked, live, target) : ({ kind: "open" } as const);
  const now = await instantAfter(session, attempt);
  return { result, settled, availability, now, ...(winner && { winner }) };
}

/** What was decided before stays, but its owner may know by now that nothing of the source can act any more. */
async function releaseEnded(session: Queryable, attempt: Attempt, committed: Disposition, end: PollEnd) {
  const { result, settled } = end;
  const now = await instantAfter(session, attempt);
  const { occupancy } = decidePoll({ committed, result, settled, availability: { kind: "open" }, now });
  if (occupancy === "release") {
    await release(session, attempt, now);
  }
}

/**
 * Decide a poll, once, and store all that follows from it in the transaction of `session`: the cursor, the time of the
 * poll, the failures that begin or end, the run and who occupies the workflow. Whatever rejects has to roll all of it
 * back. Whoever asks again is answered what was decided, whatever is given then.
 *
 * A `pending` poll has written nothing. Ask again once its source has ended or the gate that `target` told of can have
 * opened. A `lost` one is no longer, or never was, the caller's to decide.
 */
export async function decideAttempt(session: Queryable, end: PollEnd, joining: Joining): Promise<Deciding> {
  const { owner } = end;
  const locked = await lockPoll(session, owner.id);
  if (!locked) {
    return { state: "lost" };
  }
  const { attempt, heads } = locked;
  const isOwner = attempt.reservation === owner.reservation && attempt.generation === String(heads.ownerGeneration);
  if (attempt.disposition !== null) {
    if (isOwner) {
      await releaseEnded(session, attempt, attempt.disposition, end);
    }
    return { state: "decided", poll: statusOf(attempt) };
  }
  if (!isOwner) {
    return { state: "lost" };
  }
  const facts = await factsOf(session, locked, end, joining);
  const { disposition, ...decision } = decidePoll(facts);
  if (disposition === "pending") {
    return { state: "pending" };
  }
  const final = { ...decision, disposition };
  const ended = await applyDecision(session, attempt, final, { at: facts.now, run: joining.target });
  return { state: "decided", poll: statusOf(ended) };
}
