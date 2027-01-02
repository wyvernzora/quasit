import { randomUUID } from "node:crypto";

import { safeFailure } from "../../durable/safe-failure.js";
import type { Deciding } from "../../store/polls/decide.js";
import type { LogEntry } from "../../server/log-sink.js";

import { decideFailure, decideSettled } from "./decide.js";
import type { AskedPoll, Poll, PollHost, SourceEnd } from "./poll.js";
import { polledAutomation } from "./polled.js";
import { reserve, type Unreserved } from "./reserve.js";
import { sourceEnd } from "./source.js";

/** What came of a poll that this call carried out. It is `lost` if another server has the polls by now. */
type Decided = Exclude<Deciding, { state: "pending" }>;

export interface CarriedPoll {
  /** Resolves with nothing once the poll is reserved, or with why this call began none. Rejects if nobody knows. */
  readonly begun: Promise<Unreserved | undefined>;
  /** What came of the poll as soon as that is stored, or why this call began none. Rejects if nobody knows. */
  readonly answer: Promise<Decided | Unreserved>;
  /**
   * Resolves once nothing of the poll goes on any more. By then it has let go of its automation, unless it rejected.
   */
  readonly settled: Promise<void>;
}

/** Nothing of what the source was given, returned or failed with is in it, but for the code. */
function lineOf(automation: string, answer: Decided): LogEntry {
  const ended = { msg: "poll ended", automation };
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

/** Logs once that a poll is not decided, whether it is tried again or was given up. */
function undecidedLog({ log }: PollHost, automation: string) {
  let isTold = false;
  return (error: unknown) => {
    if (!isTold) {
      isTold = true;
      log({ level: "error", msg: "poll not decided", automation, error: safeFailure(error).code });
    }
  };
}

/** Ask the source, and tell what was decided as soon as it is, or that it still cannot be. */
async function carryOut(poll: Poll, tell: (decided: Decided) => void, tellUndecided: (error: unknown) => void) {
  const failed = Promise.withResolvers<SourceEnd>();
  const ended = sourceEnd(poll, failed.resolve);
  const first = await Promise.race([failed.promise, ended]);
  const early = await decideFailure(poll, first);
  if (early) {
    tell(early);
  }
  await ended;
  const decided = await decideSettled(poll, first, tellUndecided);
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
  const { automationId } = request;
  const tellUndecided = undecidedLog(host, automationId);
  const carry = async () => {
    const automation = polledAutomation(host, automationId);
    const reserved = await reserve(host, request, automation, stopping);
    if ("state" in reserved) {
      begun.resolve(reserved);
      resolve(reserved);
      return;
    }
    begun.resolve(undefined);
    const tell = (decided: Decided) => {
      host.log(lineOf(automationId, decided));
      if (decided.state === "decided" && decided.poll.reason !== undefined) {
        host.onFailure?.();
      }
      resolve(decided);
    };
    await carryOut({ ...reserved, host, request, automation, stopping, runId: randomUUID() }, tell, tellUndecided);
  };
  const settled = carry().catch((error: unknown) => {
    tellUndecided(error);
    begun.reject(error);
    reject(error);
  });
  return { begun: begun.promise, answer, settled };
}
