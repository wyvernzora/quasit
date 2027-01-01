import type { Queryable } from "../../store/queryable.js";
import { lastPolls, type PollTimer } from "../../store/polls/last.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { readTimers } from "../../store/schedules/records.js";
import { type LiveWorkflows, readPerActivation } from "../timers/live.js";

/** How soon a poll that could not begin is asked for again, unless its interval is shorter. */
const againMs = 10_000;

/** A workflow that is polled, by what is live. */
export interface TimedWorkflow extends PollTimer {
  readonly everyMs: number;
  readonly action: bigint;
  /** What this process knows of its timer. */
  readonly timer: {
    /** When its last poll was asked for, by `performance.now`, which no change of the system clock moves. */
    askedAt: number;
    /** Whether that one could not begin, for a reason that can pass. */
    isRefused: boolean;
    /** Why its workflow cannot be polled, as the log was told last. */
    told: string | undefined;
  };
}

/**
 * When the workflow is to be polled next, by `performance.now`. `toldAt` is when somebody last told that what is live
 * has changed, which may be what a refused poll waits for.
 */
export function dueAt({ everyMs, timer: { askedAt, isRefused } }: TimedWorkflow, toldAt: number) {
  if (!isRefused) {
    return askedAt + everyMs;
  }
  return toldAt >= askedAt ? toldAt : askedAt + Math.min(againMs, everyMs);
}

/** How often each workflow is polled that is switched on and has a source. */
const intervalsIn = (_: Queryable, { workflows }: LiveWorkflows) =>
  new Map(
    workflows.flatMap(({ id, enabled, producer }) =>
      enabled && producer.kind === "poll" ? [[id, producer.everyMs] as const] : [],
    ),
  );

/**
 * Reads the workflows that are polled now. A timer that was there before goes on. Another one counts from the last poll
 * that is on record for it, or else is due at once.
 */
export function timedWorkflows(reads: Queryable) {
  const intervalsOf = readPerActivation(intervalsIn);
  let known: ReadonlyMap<string, TimedWorkflow> = new Map();
  const timerOf = ({ workflowId, generation }: PollTimer) => {
    const before = known.get(workflowId);
    return before?.generation === generation ? before.timer : undefined;
  };
  return async (): Promise<readonly TimedWorkflow[]> => {
    const intervals = await intervalsOf(reads, (await readHeads(reads)).liveId);
    const live = (await readTimers(reads, [...intervals.keys()])).flatMap(({ workflowId, generation, action }) => {
      const everyMs = intervals.get(workflowId);
      const isLive = everyMs !== undefined && generation !== undefined && action !== undefined;
      return isLive ? [{ workflowId, everyMs, generation, action }] : [];
    });
    const unseen = live.filter(one => !timerOf(one));
    const agoMs = unseen.length > 0 ? await lastPolls(reads, unseen) : undefined;
    const now = performance.now();
    const begun = ({ workflowId, everyMs }: Omit<TimedWorkflow, "timer">) => ({
      askedAt: now - (agoMs?.get(workflowId) ?? everyMs),
      isRefused: false,
      told: undefined,
    });
    const timed = live.map(one => ({ ...one, timer: timerOf(one) ?? begun(one) }));
    known = new Map(timed.map(one => [one.workflowId, one]));
    return timed;
  };
}
