import { setImmediate as nextTurn } from "node:timers/promises";

import { codes, QuasitError } from "@quasit/core";

import type { SealedReads } from "../../durable/history/read-pool.js";
import type { Segment } from "../../store/occupancy/segment.js";
import { presentBlockers } from "../../store/occupancy/store.js";
import { readBindings } from "../../store/polls/cursor.js";
import { type AutomationPolls, automationPolls } from "../../store/polls/last.js";
import type { Queryable } from "../../store/queryable.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { activatedPair, settingsRow } from "../../store/saved/operations/live.js";
import { type PreviewedSlot, previewSlots } from "../../store/schedules/preview.js";
import { type LastDecision, lastDecisions, readTimers, type StoredTimer } from "../../store/schedules/records.js";
import type { Observation } from "../../triggers/progress/choice.js";
import { type Progress, type Reuse, reuseProgress, type StreamEvidence } from "../../triggers/progress/stream.js";
import { decodeSettings, type SavedAutomation } from "../activate/settings/form.js";
import { isPolling, type PollingAutomation } from "../polls/polled.js";
import { savedTimes } from "../schedules/live.js";
import type { Admitting } from "../start/start.js";
import { liveOutcomes, situationUnder } from "../start/terms.js";

import { type Judging, type Readiness, readinessOf, rootsOf } from "./readiness.js";

/** How many of the next slots of a schedule are told. */
const slotCount = 3;

/**
 * Whether the source can be read on from where it was. Of one that changed it has what a choice is about, which names
 * accounts and addresses, so that is only for whoever may choose.
 */
export type CursorState = Reuse & { readonly observed?: Observation };

export interface AutomationNow extends Pick<Readiness, "blockers"> {
  readonly automation: SavedAutomation;
  readonly generations: { readonly action: bigint; readonly timer: bigint };
  /** What keeps another start of it out now. */
  readonly occupant: Segment | undefined;
  readonly schedule?: { readonly last: LastDecision | undefined; readonly next: readonly PreviewedSlot[] };
  readonly source?: AutomationPolls & { readonly everyMs: number; readonly cursor: CursorState };
}

const unproven: Omit<StreamEvidence, "automationId" | "sourceId"> = {
  ...{ account: undefined, destination: undefined, sourceClosureDigest: undefined },
  ...{ format: undefined, contract: undefined, settingsDigest: undefined },
};

/** As the next poll would find it. */
function cursorState(
  { id: automationId, producer: { taskId: sourceId } }: PollingAutomation,
  saved: Progress | undefined,
  evidence: Readiness["evidence"],
  counted: Pick<Observation, "live" | "actionGeneration">,
): CursorState {
  const currentStream = { ...(evidence ?? unproven), automationId, sourceId };
  const reuse = reuseProgress(saved, currentStream);
  return saved && reuse.kind === "changed"
    ? {
        ...reuse,
        observed: { ...counted, cursorRevision: saved.revision, savedStream: saved.stream, currentStream },
      }
    : reuse;
}

/** None while it is switched off, or where the zone that it was accepted with is gone from the runtime. */
function nextSlots({ enabled, producer }: SavedAutomation, { bounds }: StoredTimer) {
  if (!enabled || producer.kind !== "schedule") {
    return [];
  }
  try {
    return previewSlots(savedTimes(producer), bounds, slotCount);
  } catch {
    return [];
  }
}

/** What is stored of these automations, each kind in one query for all of them. */
async function storedOf(db: Queryable, automations: readonly SavedAutomation[]) {
  const polling = automations.filter(isPolling);
  const scheduled = automations.filter(automation => !isPolling(automation));
  const idsOf = (some: readonly SavedAutomation[]) => some.map(({ id }) => id);
  return {
    timers: new Map((await readTimers(db, idsOf(automations))).map(timer => [timer.automationId, timer])),
    decisions: await lastDecisions(db, idsOf(scheduled)),
    occupants: await presentBlockers(db, automations),
    polls: await automationPolls(db, idsOf(polling)),
    cursors: await readBindings(
      db,
      polling.map(({ id, producer }) => ({ automationId: id, sourceId: producer.taskId })),
    ),
  };
}

/** All that the state of the automations is told by, of one moment but for what the clock says. */
async function readNow(db: Queryable, { tools }: Pick<Admitting, "tools">) {
  const { liveId } = await readHeads(db);
  const pair = await activatedPair(db, liveId);
  const settings = decodeSettings(await settingsRow(db, pair.settingsId));
  const { automations } = settings;
  const stored = await storedOf(db, automations);
  const roots = [...new Set(automations.flatMap(rootsOf))];
  const situation = await situationUnder({ reads: db, tools }, pair.snapshotId, settings, roots);
  return { liveId, automations, stored, situation, outcomes: await liveOutcomes(db, pair, situation, roots) };
}

type Now = Awaited<ReturnType<typeof readNow>>;

function stateOf(judging: Judging, { liveId, stored, ...startable }: Now, automation: SavedAutomation): AutomationNow {
  const { id } = automation;
  const timer = stored.timers.get(id);
  if (timer?.action === undefined || timer.generation === undefined) {
    throw new QuasitError(codes.internal, "An automation that is live has no counts");
  }
  const { action } = timer;
  const { blockers, evidence } = readinessOf(judging, startable, automation);
  const counted = { live: liveId, actionGeneration: action };
  return {
    ...{ automation, blockers, generations: { action, timer: timer.generation }, occupant: stored.occupants.get(id) },
    ...(isPolling(automation)
      ? {
          source: {
            ...stored.polls.get(id),
            everyMs: automation.producer.everyMs,
            cursor: cursorState(automation, stored.cursors.get(id), evidence, counted),
          },
        }
      : { schedule: { last: stored.decisions.get(id), next: nextSlots(automation, timer) } }),
  };
}

export interface Showing extends Judging, Pick<Admitting, "tools"> {
  readonly readView: SealedReads["readView"];
}

/**
 * How each automation of the activation that is live stands. All that is stored is read in one view. Only what this
 * process is installing is looked at later, one automation after another: that opens or fails at any time, so that an
 * answer is never more than what was so.
 */
export async function automationsNow(showing: Showing, signal: AbortSignal) {
  const now = await showing.readView(db => readNow(db, showing));
  const automations: AutomationNow[] = [];
  for (const automation of now.automations) {
    signal.throwIfAborted();
    automations.push(stateOf(showing, now, automation));
    // The first look at an input compiles the schema that is to take it, and the next slots are searched for each time.
    await nextTurn();
  }
  return { activationId: now.liveId, automations };
}
