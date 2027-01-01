import { atMost } from "../../server/at-most.js";
import { keepLooking } from "../../server/keep-looking.js";
import { logSink } from "../../server/log-sink.js";
import type { Queryable } from "../../store/queryable.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { readTimers } from "../../store/schedules/records.js";
import type { ScheduledSlot } from "../../store/schedules/slot.js";
import { dueOccurrence } from "../../triggers/occurrences.js";

import { type ReadSchedules, savedTimes, scheduleReader } from "./live.js";
import { againMs, type Scheduling, settleSlot } from "./slot.js";

/** Bounds what a clock that was set, a process that slept or a change that nobody told of can cost. */
const longestPauseMs = 10_000;
/** Each can hold what a run reaches, read from the stored tasks, and one of the sessions for reads. */
const maxPreparing = 4;

export interface Schedules {
  /** Tell that what is live has changed. Without it that is found within ten seconds. */
  readonly look: () => void;
  /** Decide nothing more, and wait for the decisions and preparations that are under way. */
  readonly close: () => Promise<void>;
}

/** The slots to decide now, and how long until the schedules name another time. */
async function lookAt(reads: Queryable, schedulesOf: ReadSchedules, underWay: ReadonlySet<string>) {
  const schedules = await schedulesOf(reads, (await readHeads(reads)).liveId);
  const due: ScheduledSlot[] = [];
  let nextInMs = Infinity;
  for (const { workflowId, generation, bounds } of await readTimers(reads, [...schedules.keys()])) {
    const schedule = schedules.get(workflowId)?.schedule;
    if (!schedule || generation === undefined) {
      continue;
    }
    const at = dueOccurrence(schedule, bounds);
    if (at !== undefined && !underWay.has(workflowId)) {
      due.push({ workflowId, timerGeneration: generation, at });
    }
    const next = schedule.nextRun(new Date(bounds.now))?.getTime() ?? Infinity;
    nextInMs = Math.min(nextInMs, next - bounds.now);
  }
  return { due, nextInMs };
}

/**
 * Start the runs that the schedules of saved workflows name, until it is closed. Open it after what installs what is
 * live and what carries out the runs, and close it before them. It closes nothing that it is given. `timesOf` is for
 * tests, which cannot wait for the whole minutes that a schedule names.
 */
export function openSchedules(given: Scheduling, timesOf = savedTimes): Schedules {
  const scheduling = { ...given, log: logSink(given.log) };
  const schedulesOf = scheduleReader(timesOf, scheduling.log);
  const inPlace = atMost(maxPreparing);
  /** The slots that are being decided, by their workflows. */
  const underWay = new Map<string, Promise<void>>();
  let isUnread = false;
  const looking = keepLooking(async stopping => {
    // One that is decided during the look may be due by what was read before.
    const before = new Set(underWay.keys());
    try {
      const { due, nextInMs } = await lookAt(given.reads, schedulesOf, before);
      isUnread = false;
      for (const slot of due) {
        const settling = settleSlot({ ...scheduling, schedulesOf, inPlace, stopping }, slot);
        underWay.set(
          slot.workflowId,
          settling.finally(() => {
            underWay.delete(slot.workflowId);
            // Another time can have come meanwhile, and no look took it.
            looking.look();
          }),
        );
      }
      return Math.min(nextInMs, longestPauseMs);
    } catch {
      if (!isUnread && !stopping.aborted) {
        isUnread = true;
        scheduling.log({ level: "error", msg: "schedules not read", code: "schedules_unavailable" });
      }
      return againMs;
    }
  });
  return {
    look: looking.look,
    async close() {
      await looking.stop();
      await Promise.all(underWay.values());
    },
  };
}
