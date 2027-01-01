import { randomUUID } from "node:crypto";

import type { PollRequest } from "../../store/polls/reserve.js";
import type { LogEntry } from "../../triggers/run.js";

import type { CarriedPoll } from "./carry-out.js";
import type { TimedWorkflow } from "./due.js";

/**
 * So many polls of timers go on at once. All that they do in the database goes through its one session, which others
 * wait for too, and the time of a source runs while it waits.
 */
const mostAtOnce = 20;

interface Asking {
  readonly poll: (request: PollRequest) => CarriedPoll;
  readonly log: (entry: LogEntry) => void;
  /** Called once nothing of a poll goes on any more: there is room for another, and its own can be due again. */
  readonly onSettled: () => void;
}

/** Why no poll was begun, or nothing for one that took place. */
function refusalOf(answer: Awaited<CarriedPoll["answer"]>) {
  if (answer.state === "refused") {
    return answer.reason;
  }
  return answer.state === "unconfirmed" ? answer.state : undefined;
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

/** Answers what asks for the poll of a workflow, but for no second one while one goes on. Without room it stays due. */
export function asker({ poll, log, onSettled }: Asking) {
  /** The timer that each workflow was last to be polled by, of those whose polls go on. */
  const underWay = new Map<string, TimedWorkflow["timer"]>();
  async function follow(workflow: TimedWorkflow, { answer, settled }: CarriedPoll) {
    const { workflowId, timer } = workflow;
    // One that rejects can have been reserved. It then has the workflow, so the next one finds it busy.
    const refusal = await answer.then(refusalOf, () => "failed" as const);
    await settled;
    const latest = underWay.get(workflowId) ?? timer;
    underWay.delete(workflowId);
    if (refusal === undefined) {
      timer.told = undefined;
    } else {
      tell(log, workflow, refusal);
      const hasHadItsTime = refusal === "busy" || refusal === "stopped";
      // Another timer that came meanwhile was skipped for a poll that never was.
      latest.isRefused = latest !== timer || !hasHadItsTime;
    }
    onSettled();
  }
  return (workflow: TimedWorkflow) => {
    const { workflowId, action: actionGeneration, generation: timerGeneration, timer } = workflow;
    const isUnderWay = underWay.has(workflowId);
    if (!isUnderWay && underWay.size >= mostAtOnce) {
      return;
    }
    timer.askedAt = performance.now();
    timer.isRefused = false;
    if (isUnderWay) {
      underWay.set(workflowId, timer);
      log(skipped(workflowId));
      return;
    }
    const origin = { kind: "timer", timerGeneration } as const;
    const carried = poll({ decisionId: randomUUID(), workflowId, actionGeneration, origin });
    underWay.set(workflowId, timer);
    void follow(workflow, carried);
  };
}
