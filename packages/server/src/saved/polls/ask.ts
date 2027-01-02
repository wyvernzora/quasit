import { randomUUID } from "node:crypto";

import type { PollRequest } from "../../store/polls/reserve.js";
import type { LogEntry } from "../../server/log-sink.js";

import type { CarriedPoll } from "./carry-out.js";
import type { TimedAutomation } from "./due.js";

/**
 * So many polls of timers are prepared and reserved at once, so that no more of them wait for the one session of the
 * database, which others wait for too. One that is reserved no longer counts, since its source can wait for long.
 */
const mostAtOnce = 20;
/** How soon a poll that could not begin is asked for again, unless its interval is shorter. */
const againMs = 10_000;

interface Asking {
  readonly poll: (request: PollRequest) => CarriedPoll;
  readonly log: (entry: LogEntry) => void;
  /** Called once a poll is reserved or refused, which leaves room for another. */
  readonly onBegun: () => void;
}

/** Why no poll was begun, or nothing for one that took place. */
function refusalOf(begun: Awaited<CarriedPoll["begun"]>) {
  if (begun?.state === "refused") {
    return begun.reason;
  }
  return begun?.state === "unconfirmed" ? begun.state : undefined;
}

function hasHadItsTime(timer: TimedAutomation["timer"], nextAt: number) {
  timer.dueAt = nextAt;
  timer.canComeForward = false;
}

const skipped = (automation: string): LogEntry => ({ level: "info", msg: "poll skipped", automation, reason: "busy" });

function tell(log: Asking["log"], { automationId: automation, timer }: TimedAutomation, refusal: string) {
  if (refusal === "busy") {
    log(skipped(automation));
  } else if ((refusal === "unavailable" || refusal === "unconfirmed") && timer.told !== refusal) {
    timer.told = refusal;
    log({ level: "warn", msg: "poll refused", automation, reason: refusal });
  }
}

/**
 * Answers what asks for the poll of an automation. One whose own poll goes on is skipped. One that is being prepared,
 * or that there is no room for, stays due.
 */
export function asker({ poll, log, onBegun }: Asking) {
  const preparing = new Set<string>();
  const goingOn = new Set<string>();
  async function follow(automation: TimedAutomation, { begun, settled }: CarriedPoll, askedAt: number) {
    const { automationId, everyMs, timer } = automation;
    // One that rejects can have been reserved. It then has the automation, so the next one finds it busy.
    const refusal = await begun.then(refusalOf, () => "failed" as const);
    preparing.delete(automationId);
    if (refusal === undefined) {
      timer.told = undefined;
      goingOn.add(automationId);
    } else {
      tell(log, automation, refusal);
    }
    if (refusal === undefined || refusal === "busy" || refusal === "stopped") {
      const now = performance.now();
      // The times that passed while it was prepared are skipped.
      hasHadItsTime(timer, now + everyMs - ((now - askedAt) % everyMs));
    } else if (refusal === "stale") {
      // Something else is live, which the next look reads.
      timer.dueAt = askedAt;
    }
    onBegun();
    await settled;
    goingOn.delete(automationId);
  }
  return (automation: TimedAutomation) => {
    const { automationId, everyMs, action: actionGeneration, generation: timerGeneration, timer } = automation;
    const now = performance.now();
    if (goingOn.has(automationId)) {
      hasHadItsTime(timer, now + everyMs);
      log(skipped(automationId));
    } else if (!preparing.has(automationId) && preparing.size < mostAtOnce) {
      const origin = { kind: "timer", timerGeneration } as const;
      const carried = poll({ decisionId: randomUUID(), automationId, actionGeneration, origin });
      preparing.add(automationId);
      // As if it were refused, until it is known.
      timer.dueAt = now + Math.min(againMs, everyMs);
      timer.canComeForward = true;
      void follow(automation, carried, now);
    }
  };
}
