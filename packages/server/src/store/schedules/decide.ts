import type { Cron } from "croner";

import { recordTransitions } from "../../runs/episodes/subject.js";
import {
  isTimely,
  namesTime,
  type OccurrenceBounds,
  type Suppression,
  suppressionOf,
} from "../../triggers/occurrences.js";
import type { Availability, EpisodeTransition } from "../../triggers/progress/outcome.js";
import type { AutomationFacts } from "../../runs/episodes/subject.js";
import { postgresOccupancyStore } from "../occupancy/store.js";
import type { Queryable } from "../queryable.js";
import { lockHeads } from "../saved/draft/heads.js";
import { type Guard, lockGuard } from "../saved/operations/guard.js";

import { insertStart, readBounds, recordedDecision, writeDecision } from "./records.js";
import { type ScheduledSlot, scheduledRunId, type SlotDecision, validSlot } from "./slot.js";

/** What an automation with a schedule comes to under one activation. */
export interface LiveSchedule {
  readonly schedule: Cron;
  readonly overlap: boolean;
  /** What is kept of the automation if its target is refused, by the settings of that activation. */
  readonly facts: Omit<AutomationFacts, "sourceId">;
}

export interface SlotJoining {
  /**
   * The schedule of the automation under the activation that is live, or nothing if it has none that is enabled. Asked
   * under the locks of the workspace and of the automation. Like `available`, it may lock what grants access, but no
   * stronger than `FOR SHARE`, and waits for nothing else.
   */
  readonly present: (
    session: Queryable,
    asked: { readonly activationId: string; readonly automationId: string },
  ) => Promise<LiveSchedule | undefined>;
  /**
   * Whether the run can start under what is live, but for what occupies the automation. One that was prepared under
   * another activation answers `closed`, is prepared again and offered again.
   */
  readonly available: (session: Queryable, activationId: string) => Promise<Availability>;
  /** Queue the run under this ID, which `scheduledRunId` tells before, in the transaction of the session. */
  readonly enqueue: (session: Queryable, runId: string) => Promise<unknown>;
}

export type SlotDeciding =
  | { readonly state: "decided"; readonly decision: SlotDecision }
  | { readonly state: "pending" }
  | {
      readonly state: "refused";
      readonly reason: "unknown" | "stale" | "untimely" | Suppression | "disabled";
    };

const refused = (reason: Extract<SlotDeciding, { state: "refused" }>["reason"]) =>
  ({ state: "refused", reason }) as const;

/** What keeps the timer from deciding the slot, by what is stored of the automation. */
function hindrance({ timer }: Guard, { timerGeneration, at }: ScheduledSlot, bounds: OccurrenceBounds) {
  if (timer !== String(timerGeneration)) {
    return "stale";
  }
  return isTimely(at, bounds.now) ? suppressionOf(at, bounds) : "untimely";
}

type Final = Exclude<Availability, { kind: "closed" }>;

const dispositions = { open: "admitted", busy: "busy", refused: "refused" } as const;

function transitionOf(availability: Final): EpisodeTransition {
  if (availability.kind === "refused") {
    return { kind: "enter", error: availability.error };
  }
  return { kind: availability.kind === "open" ? "clear" : "preserve" };
}

/** Queue the run of the slot, which occupies the automation from now on. */
async function start(session: Queryable, slot: ScheduledSlot, now: number, enqueue: SlotJoining["enqueue"]) {
  const runId = scheduledRunId(slot);
  await enqueue(session, runId);
  await insertStart(session, slot, runId);
  await postgresOccupancyStore(session).open(slot.automationId, { kind: "run", id: runId }, now);
  return runId;
}

/** What the decision of a slot is stored with. */
interface Storing extends Pick<LiveSchedule, "facts"> {
  readonly availability: Final;
  readonly action: string;
  readonly now: number;
}

/** Store all that is decided of an undecided slot. Whatever fails has to roll all of it back. */
async function store(
  session: Queryable,
  { automationId, timerGeneration, at }: ScheduledSlot,
  { availability, action, now, facts }: Storing,
  enqueue: SlotJoining["enqueue"],
) {
  const slot = { automationId, timerGeneration, at };
  const decision: SlotDecision = {
    ...{ ...slot, disposition: dispositions[availability.kind] },
    ...(availability.kind === "refused" && { reason: availability.error }),
    ...(availability.kind === "open" && { runId: await start(session, slot, now, enqueue) }),
  };
  const targetRefusal = transitionOf(availability);
  await recordTransitions(session, automationId, { sourceFailure: { kind: "preserve" }, targetRefusal }, facts);
  await writeDecision(session, decision, { action, decidedAt: now });
  return decision;
}

/**
 * Decide a slot, once for the automation whatever timer asks, and store all that follows from it in the transaction of
 * `session`: the run, who occupies the automation, the failure that begins or ends and the slot itself. Whatever
 * rejects has to roll all of it back.
 *
 * Whoever asks again, also after a commit that nobody knows the end of, is answered what was decided, whatever has
 * changed since. An admitted slot is answered so for as long as its run is kept. One that was `busy` or `refused` is
 * answered so until its timer has decided a later one. After that it is refused as any slot that is not for this timer
 * to decide, with the reason that then applies. No run comes of it either way.
 *
 * A `pending` slot has written nothing. Ask again once the gate that `available` told of can have opened, in another
 * transaction, until the slot is `untimely`. A `refused` one has written nothing either: it is not, or no longer, for
 * this timer to decide. That the run itself is refused is a decision.
 */
export async function decideSlot(session: Queryable, slot: ScheduledSlot, joining: SlotJoining): Promise<SlotDeciding> {
  const { automationId } = slot;
  validSlot(slot);
  const { liveId: activationId } = await lockHeads(session);
  const guard = await lockGuard(session, automationId);
  const decision = await recordedDecision(session, slot);
  if (decision) {
    return { state: "decided", decision };
  }
  if (!guard || guard.isRetired) {
    return refused("unknown");
  }
  // Only after the locks, since a wait for them takes time and another decision can come before this one.
  const bounds = await readBounds(session, automationId);
  const reason = hindrance(guard, slot, bounds);
  if (reason) {
    return refused(reason);
  }
  const live = await joining.present(session, { activationId, automationId });
  if (!live || !namesTime(live.schedule, slot.at)) {
    return refused("disabled");
  }
  const { now } = bounds;
  const check = { overlap: live.overlap, now, dueAt: slot.at };
  const blocker = await postgresOccupancyStore(session).blocker(automationId, check);
  // Before a gate is asked, since no wait for it makes the automation free when the slot was due.
  const availability = blocker ? ({ kind: "busy" } as const) : await joining.available(session, activationId);
  if (availability.kind === "closed") {
    return { state: "pending" };
  }
  const storing = { availability, action: guard.action, now, facts: live.facts };
  const stored = await store(session, slot, storing, joining.enqueue);
  return { state: "decided", decision: stored };
}
