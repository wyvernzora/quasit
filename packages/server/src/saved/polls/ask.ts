import { randomUUID } from "node:crypto";

import type { PollRequest } from "../../store/polls/reserve.js";
import type { LogEntry } from "../../server/log-sink.js";

import type { CarriedPoll } from "./carry-out.js";
import type { TimedWorkflow } from "./due.js";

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

function hasHadItsTime(timer: TimedWorkflow["timer"], nextAt: number) {
  timer.dueAt = nextAt;
  timer.canComeForward = false;
}

const skipped = (workflow: string): LogEntry => ({ level: "info", msg: "poll skipped", workflow, reason: "busy" });

function tell(log: Asking["log"], { workflowId: workflow, timer }: TimedWorkflow, refusal: string) {
  if (refusal === "busy") {
    log(skipped(workflow));
  } else if ((refusal === "unavailable" || refusal === "unconfirmed") && timer.told !== refusal) {
    timer.told = refusal;
    log({ level: "warn", msg: "poll refused", workflow, reason: refusal });
  }
}

/**
 * Answers what asks for the poll of a workflow. One whose own poll goes on is skipped. One that is being prepared, or
 * that there is no room for, stays due.
 */
export function asker({ poll, log, onBegun }: Asking) {
  const preparing = new Set<string>();
  const goingOn = new Set<string>();
  async function follow(workflow: TimedWorkflow, { begun, settled }: CarriedPoll, askedAt: number) {
    const { workflowId, everyMs, timer } = workflow;
    // One that rejects can have been reserved. It then has the workflow, so the next one finds it busy.
    const refusal = await begun.then(refusalOf, () => "failed" as const);
    preparing.delete(workflowId);
    if (refusal === undefined) {
      timer.told = undefined;
      goingOn.add(workflowId);
    } else {
      tell(log, workflow, refusal);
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
    goingOn.delete(workflowId);
  }
  return (workflow: TimedWorkflow) => {
    const { workflowId, everyMs, action: actionGeneration, generation: timerGeneration, timer } = workflow;
    const now = performance.now();
    if (goingOn.has(workflowId)) {
      hasHadItsTime(timer, now + everyMs);
      log(skipped(workflowId));
    } else if (!preparing.has(workflowId) && preparing.size < mostAtOnce) {
      const origin = { kind: "timer", timerGeneration } as const;
      const carried = poll({ decisionId: randomUUID(), workflowId, actionGeneration, origin });
      preparing.add(workflowId);
      // As if it were refused, until it is known.
      timer.dueAt = now + Math.min(againMs, everyMs);
      timer.canComeForward = true;
      void follow(workflow, carried, now);
    }
  };
}
