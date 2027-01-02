import type { Cron } from "croner";

import type { Queryable } from "../../store/queryable.js";
import type { LiveSchedule } from "../../store/schedules/decide.js";
import type { LogEntry } from "../../server/log-sink.js";
import { scheduleOf } from "../../triggers/schedule-settings.js";
import { problem } from "../activate/effect/input.js";
import type { ScheduleProducer } from "../changes/automation.js";
import { type LiveAutomations, readPerActivation } from "../timers/live.js";

/** The times that a schedule names. */
export type TimesOf = (schedule: ScheduleProducer) => Cron;

export const savedTimes: TimesOf = ({ cron, timezone }) => scheduleOf(undefined, { cron, timezone }, problem);

/**
 * What the schedules of an activation come to, by the IDs of their automations. Those that are switched off are not
 * there.
 */
export type ReadSchedules = (db: Queryable, activationId: string) => Promise<ReadonlyMap<string, LiveSchedule>>;

const scheduledIn = ({ automations }: LiveAutomations) =>
  automations.flatMap(({ producer, ...automation }) =>
    automation.enabled && producer.kind === "schedule" ? [{ ...automation, producer }] : [],
  );

export const scheduleReader = (timesOf: TimesOf, log: (entry: LogEntry) => void): ReadSchedules =>
  readPerActivation(live => {
    const schedules = new Map<string, LiveSchedule>();
    for (const { id, name, taskId, producer, overlap } of scheduledIn(live)) {
      let schedule: Cron;
      try {
        schedule = timesOf(producer);
      } catch {
        // It was accepted and cannot be read any more, as in a zone that the runtime has dropped.
        log({ level: "error", msg: "schedule not read", automation: id });
        continue;
      }
      schedules.set(id, { schedule, overlap, facts: { name, targetId: taskId } });
    }
    return schedules;
  });
