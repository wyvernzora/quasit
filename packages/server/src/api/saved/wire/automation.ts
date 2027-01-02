import type { CursorObservation, SavedAutomationState, AutomationPoll } from "@quasit/api/internal";

import type { CursorState, AutomationNow } from "../../../saved/state/automations.js";
import type { PollStatus } from "../../../store/polls/attempt.js";
import type { Observation } from "../../../triggers/progress/choice.js";

const maxBlockers = 20;

const wirePoll = ({ id, disposition, reason, runId }: PollStatus): AutomationPoll => ({
  ...{ pollId: id, disposition },
  ...(reason && { reason }),
  ...(runId && { runId }),
});

/** Nothing of evidence that changed is missing. */
const wireObserved = ({ live, actionGeneration, cursorRevision, ...streams }: Observation): CursorObservation => ({
  ...{ live, actionGeneration: String(actionGeneration), cursorRevision: String(cursorRevision) },
  savedStream: streams.savedStream as CursorObservation["savedStream"],
  currentStream: streams.currentStream as CursorObservation["currentStream"],
});

function wireCursor(cursor: CursorState, mayOperate: boolean) {
  switch (cursor.kind) {
    case "unproven":
      return { state: cursor.kind, missing: [...cursor.missing] };
    case "changed": {
      const { kind: state, changed, requires, observed } = cursor;
      return {
        ...{ state, changed: [...changed], requires },
        ...(mayOperate && observed && { observed: wireObserved(observed) }),
      };
    }
    default:
      return { state: cursor.progress.cursor === undefined ? ("none" as const) : ("bound" as const) };
  }
}

function wireOccupant({ kind, id, phase, startAt }: NonNullable<AutomationNow["occupant"]>) {
  return { phase, since: startAt, ...(kind === "poll" ? { pollId: id } : { runId: id }) };
}

function wireSchedule({ last, next }: NonNullable<AutomationNow["schedule"]>) {
  return {
    ...(last && {
      last: {
        ...{ slot: last.at, decidedAt: last.decidedAt, disposition: last.disposition },
        ...(last.reason && { reason: last.reason }),
        ...(last.runId && { runId: last.runId }),
      },
    }),
    next: [...next],
  };
}

function wireSource({ everyMs, last, current, cursor }: NonNullable<AutomationNow["source"]>, mayOperate: boolean) {
  return {
    everyMs,
    ...(last && { last: wirePoll(last) }),
    ...(current && { current: wirePoll(current) }),
    cursor: wireCursor(cursor, mayOperate),
  };
}

export function wireAutomation(now: AutomationNow, mayOperate: boolean): SavedAutomationState {
  const { automation, generations, blockers, occupant, schedule, source } = now;
  return {
    ...{ automationId: automation.id, enabled: automation.enabled },
    ...{ actionGeneration: String(generations.action), timerGeneration: String(generations.timer) },
    ...{ isReady: blockers.length === 0, blockers: blockers.slice(0, maxBlockers) },
    omitted: Math.max(0, blockers.length - maxBlockers),
    ...(occupant && { occupiedBy: wireOccupant(occupant) }),
    ...(schedule && { schedule: wireSchedule(schedule) }),
    ...(source && { source: wireSource(source, mayOperate) }),
  };
}
