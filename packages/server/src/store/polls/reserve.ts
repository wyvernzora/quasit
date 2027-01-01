import { randomUUID } from "node:crypto";

import type { Json } from "@quasit/core";

import type { PollOwner } from "../../durable/changes/owner.js";
import { type Progress, type Reuse, reuseProgress, type StreamEvidence } from "../../triggers/progress/stream.js";
import { validText } from "../failure.js";
import { postgresOccupancyStore } from "../occupancy/store.js";
import type { Queryable } from "../queryable.js";
import { lockHeads } from "../saved/draft/heads.js";
import { type Guard, lockGuard } from "../saved/operations/guard.js";
import { databaseNow } from "../saved/operations/live.js";

import { insertAttempt, type PollReceipt, type PollStatus, readAttempt, statusOf } from "./attempt.js";
import { bindCursor, readCursor } from "./cursor.js";
import { encodeStream, type SourceKey } from "./encoded.js";
import { type LivePoll, type Present, streamOf } from "./live.js";

/** What asked for a poll: a timer, by the count it was started under, or a command, whose receipt the poll refers to. */
export type PollOrigin =
  { readonly kind: "timer"; readonly timerGeneration: bigint } | ({ readonly kind: "request" } & PollReceipt);

export interface PollRequest {
  /** Made for this one poll, and the same however often it is asked for. */
  readonly decisionId: string;
  readonly workflowId: string;
  /** As whoever asks last saw it. */
  readonly actionGeneration: bigint;
  readonly origin: PollOrigin;
}

export type Reserving =
  | { readonly state: "reserved"; readonly owner: PollOwner; readonly cursor?: Json }
  | { readonly state: "recorded"; readonly poll: PollStatus }
  | { readonly state: "unconfirmed"; readonly reuse: Extract<Reuse, { kind: "unproven" | "changed" }> }
  | {
      readonly state: "refused";
      readonly reason: "unknown" | "stale" | "disabled" | "unavailable" | "busy";
    };

interface Open {
  readonly live: LivePoll;
  readonly activationId: string;
  readonly generation: string;
  readonly progress: Progress;
}

/** Store the poll and let it occupy the workflow. Its token is new, and only the answer to this call has it. */
async function open(session: Queryable, { decisionId, workflowId, ...request }: PollRequest, opening: Open) {
  const { live, activationId, generation, progress } = opening;
  const { origin } = request;
  const { binding, sourceId, targetId } = live;
  const at = await databaseNow(session);
  const owner: PollOwner = {
    ...{ kind: "poll", id: decisionId, reservation: randomUUID(), generation, binding },
    ...{ action: String(request.actionGeneration), cursor: String(progress.revision) },
    ...(origin.kind === "timer"
      ? { origin: origin.kind, timer: String(origin.timerGeneration) }
      : { origin: origin.kind }),
  };
  await insertAttempt(session, {
    ...{ owner, workflowId, sourceId, targetId, activationId, at },
    stream: encodeStream(progress.stream),
    receipt: origin.kind === "request" ? origin : undefined,
  });
  await postgresOccupancyStore(session).open(workflowId, { kind: "poll", id: decisionId }, at);
  return owner;
}

type Refused = Extract<Reserving, { state: "refused" }>;

const refused = (reason: Refused["reason"]): Refused => ({ state: "refused", reason });

/** Whether the workflow still is what whoever asks for the poll saw. */
function staleness(guard: Guard | undefined, { actionGeneration, origin }: PollRequest) {
  if (!guard || guard.isRetired) {
    return refused("unknown");
  }
  const isSame =
    guard.action === String(actionGeneration) &&
    (origin.kind === "request" || guard.timer === String(origin.timerGeneration));
  return isSame ? undefined : refused("stale");
}

/** What keeps this poll from starting now, if anything does. */
async function hindrance(session: Queryable, { workflowId, origin }: PollRequest, live: LivePoll) {
  if (origin.kind === "timer" && !live.enabled) {
    return refused("disabled");
  }
  const { overlap } = live;
  const now = await databaseNow(session);
  const blocker = await postgresOccupancyStore(session).blocker(workflowId, { overlap, now });
  return blocker ? refused("busy") : undefined;
}

/**
 * Whether the stream that is live may be read on from what is saved. Where no cursor was ever returned there is nothing
 * that a changed source could misread, so the row is bound anew. A cursor that is null is one that was returned.
 */
export function reuseSaved(saved: Progress | undefined, current: StreamEvidence): Reuse {
  const reuse = reuseProgress(saved, current);
  return saved && reuse.kind === "changed" && saved.cursor === undefined
    ? { kind: "bind", progress: { stream: current, revision: saved.revision + 1n } }
    : reuse;
}

/** The progress to go on from, which is bound to the stream that is live now if it was not bound before. */
async function confirmed(session: Queryable, key: SourceKey, live: LivePoll, activationId: string) {
  const reuse = reuseSaved(await readCursor(session, key), streamOf(live, key.workflowId));
  if (reuse.kind === "bind") {
    await bindCursor(session, key, reuse.progress, activationId);
  }
  return reuse;
}

/**
 * Reserve a poll, once however often it is asked for. Only `reserved` lets the caller begin it, and only once the
 * transaction of `session` is confirmed. Whoever asks again, also after a commit that nobody knows the end of, learns
 * how the poll stands. Nothing is written unless it is reserved. A command whose receipt is not stored yet gives
 * `storeReceipt`, which is called once nothing keeps the poll from being reserved.
 */
export async function reservePoll(
  session: Queryable,
  request: PollRequest,
  present: Present,
  storeReceipt?: () => Promise<unknown>,
): Promise<Reserving> {
  const { decisionId, workflowId } = request;
  validText(decisionId, workflowId);
  const { liveId: activationId, ownerGeneration } = await lockHeads(session);
  const guard = await lockGuard(session, workflowId);
  const recorded = await readAttempt(session, decisionId);
  if (recorded) {
    return { state: "recorded", poll: statusOf(recorded) };
  }
  const stale = staleness(guard, request);
  if (stale) {
    return stale;
  }
  const live = await present(session, { activationId, workflowId });
  if (!live) {
    return refused("unavailable");
  }
  const refusal = await hindrance(session, request, live);
  if (refusal) {
    return refusal;
  }
  const reuse = await confirmed(session, { workflowId, sourceId: live.sourceId }, live, activationId);
  if (reuse.kind === "unproven" || reuse.kind === "changed") {
    return { state: "unconfirmed", reuse };
  }
  const { progress } = reuse;
  await storeReceipt?.();
  const owner = await open(session, request, { live, activationId, generation: String(ownerGeneration), progress });
  return { state: "reserved", owner, ...(progress.cursor !== undefined && { cursor: progress.cursor }) };
}
