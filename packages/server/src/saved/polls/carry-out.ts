import { randomUUID } from "node:crypto";

import { safeFailure } from "../../durable/safe-failure.js";
import type { Deciding } from "../../store/polls/decide.js";
import type { LogEntry } from "../../server/log-sink.js";

import { decideFailure, decideSettled } from "./decide.js";
import type { AskedPoll, Poll, PollHost, SourceEnd } from "./poll.js";
import { polledWorkflow } from "./polled.js";
import { reserve, type Unreserved } from "./reserve.js";
import { sourceEnd } from "./source.js";

/** What came of a poll that this call carried out. It is `lost` if another server has the polls by now. */
type Decided = Exclude<Deciding, { state: "pending" }>;

export interface CarriedPoll {
  /** Resolves with nothing once the poll is reserved, or with why this call began none. Rejects if nobody knows. */
  readonly begun: Promise<Unreserved | undefined>;
  /** What came of the poll as soon as that is stored, or why this call began none. Rejects if nobody knows. */
  readonly answer: Promise<Decided | Unreserved>;
  /** Resolves once nothing of the poll goes on any more. By then it has let go of its workflow, unless it rejected. */
  readonly settled: Promise<void>;
}

/** Nothing of what the source was given, returned or failed with is in it, but for the code. */
function lineOf(workflow: string, answer: Decided): LogEntry {
  const ended = { msg: "poll ended", workflow };
  if (answer.state === "lost") {
    return { level: "warn", ...ended, outcome: answer.state };
  }
  const { disposition, reason, runId } = answer.poll;
  return {
    ...{ level: reason === undefined ? "info" : "error", ...ended, outcome: disposition },
    ...(runId !== undefined && { runId }),
    ...(reason !== undefined && { error: reason }),
  };
}

/** Ask the source, and tell what was decided as soon as it is. */
async function carryOut(poll: Poll, tell: (decided: Decided) => void) {
  const failed = Promise.withResolvers<SourceEnd>();
  const ended = sourceEnd(poll, failed.resolve);
  const first = await Promise.race([failed.promise, ended]);
  const early = await decideFailure(poll, first);
  if (early) {
    tell(early);
  }
  await ended;
  const decided = await decideSettled(poll, first);
  if (!early) {
    tell(decided);
  }
}

/**
 * Carry out one poll that somebody asks for, from its reservation to its decision. Only the call that reserves it does,
 * however often it is asked for. Its source is asked once, whatever becomes of the decision.
 */
export function carryOutPoll(host: PollHost, request: AskedPoll, stopping: AbortSignal): CarriedPoll {
  const begun = Promise.withResolvers<Unreserved | undefined>();
  const { promise: answer, resolve, reject } = Promise.withResolvers<Decided | Unreserved>();
  // Whoever asked may wait only for one of them, or only for its end.
  begun.promise.catch(() => undefined);
  answer.catch(() => undefined);
  const { workflowId } = request;
  const carry = async () => {
    const workflow = polledWorkflow(host, workflowId);
    const reserved = await reserve(host, request, workflow, stopping);
    if ("state" in reserved) {
      begun.resolve(reserved);
      resolve(reserved);
      return;
    }
    begun.resolve(undefined);
    await carryOut({ ...reserved, host, request, workflow, stopping, runId: randomUUID() }, decided => {
      host.log(lineOf(workflowId, decided));
      if (decided.state === "decided" && decided.poll.reason !== undefined) {
        host.onFailure?.();
      }
      resolve(decided);
    });
  };
  const settled = carry().catch((error: unknown) => {
    host.log({ level: "error", msg: "poll not decided", workflow: workflowId, error: safeFailure(error).code });
    begun.reject(error);
    reject(error);
  });
  return { begun: begun.promise, answer, settled };
}
