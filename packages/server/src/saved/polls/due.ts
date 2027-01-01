import type { Queryable } from "../../store/queryable.js";
import { lastPolls, type PollTimer } from "../../store/polls/last.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { readTimers } from "../../store/schedules/records.js";
import { type LiveWorkflows, readPerActivation } from "../timers/live.js";

/** A workflow that is polled, by what is live. */
export interface TimedWorkflow extends PollTimer {
  readonly everyMs: number;
  readonly action: bigint;
  /** What this process knows of its timer. */
  readonly timer: {
    /** When it is to be polled next, by `performance.now`, which no change of the system clock moves. */
    dueAt: number;
    /** Whether no poll has begun since one was asked for, so that a change of what is live can let it begin sooner. */
    canComeForward: boolean;
    /** Why its workflow cannot be polled, as the log was told last. */
    told: string | undefined;
  };
}

/** How often each workflow is polled that is switched on and has a source. */
const intervalsIn = (_: Queryable, { workflows }: LiveWorkflows) =>
  new Map(
    workflows.flatMap(({ id, enabled, producer }) =>
      enabled && producer.kind === "poll" ? [[id, producer.everyMs] as const] : [],
    ),
  );

type IntervalsOf = ReturnType<typeof readPerActivation<ReturnType<typeof intervalsIn>>>;
type LiveWorkflow = Omit<TimedWorkflow, "timer">;

/** The workflows that one activation has polled, which is live once they are read. */
async function liveNow(reads: Queryable, intervalsOf: IntervalsOf): Promise<readonly LiveWorkflow[]> {
  const { liveId } = await readHeads(reads);
  const intervals = await intervalsOf(reads, liveId);
  const timers = await readTimers(reads, [...intervals.keys()]);
  // Else the timers can be those of another activation than the intervals.
  if ((await readHeads(reads)).liveId !== liveId) {
    return liveNow(reads, intervalsOf);
  }
  return timers.flatMap(({ workflowId, generation, action }) => {
    const everyMs = intervals.get(workflowId);
    const isLive = everyMs !== undefined && generation !== undefined && action !== undefined;
    return isLive ? [{ workflowId, everyMs, generation, action }] : [];
  });
}

/**
 * Reads the workflows that are polled now. A timer that was there `before` goes on. Another one counts from the last
 * poll that is on record for it, or else is due at once.
 */
export function timedWorkflows(reads: Queryable) {
  const intervalsOf = readPerActivation(intervalsIn);
  return async (before: readonly TimedWorkflow[]): Promise<readonly TimedWorkflow[]> => {
    const known = new Map(before.map(one => [one.workflowId, one]));
    const timerOf = ({ workflowId, generation }: PollTimer) => {
      const same = known.get(workflowId);
      return same?.generation === generation ? same.timer : undefined;
    };
    const live = await liveNow(reads, intervalsOf);
    const unseen = live.filter(one => !timerOf(one));
    const agoMs = unseen.length > 0 ? await lastPolls(reads, unseen) : undefined;
    const now = performance.now();
    const firstOf = ({ workflowId, everyMs }: LiveWorkflow) => ({
      dueAt: now - (agoMs?.get(workflowId) ?? everyMs) + everyMs,
      canComeForward: false,
      told: undefined,
    });
    return live.map(one => ({ ...one, timer: timerOf(one) ?? firstOf(one) }));
  };
}
