import type { Cron } from "croner";

import type { Queryable } from "../../store/queryable.js";
import { taskNames } from "../../store/saved/operations/live.js";
import type { LiveSchedule } from "../../store/schedules/decide.js";
import type { LogEntry } from "../../triggers/run.js";
import { scheduleOf } from "../../triggers/schedule-settings.js";
import { problem } from "../activate/effect/input.js";
import type { ScheduleProducer } from "../changes/workflow.js";
import { type LiveWorkflows, readPerActivation } from "../timers/live.js";

/** The times that a schedule names. */
export type TimesOf = (schedule: ScheduleProducer) => Cron;

export const savedTimes: TimesOf = ({ cron, timezone }) => scheduleOf(undefined, { cron, timezone }, problem);

/** What the schedules of an activation come to, by the IDs of their workflows. Those that are switched off are not there. */
export type ReadSchedules = (db: Queryable, activationId: string) => Promise<ReadonlyMap<string, LiveSchedule>>;

const scheduledIn = ({ workflows }: LiveWorkflows) =>
  workflows.flatMap(({ producer, ...workflow }) =>
    workflow.enabled && producer.kind === "schedule" ? [{ ...workflow, producer }] : [],
  );

export const scheduleReader = (timesOf: TimesOf, log: (entry: LogEntry) => void): ReadSchedules =>
  readPerActivation(async (db, live) => {
    const workflows = scheduledIn(live);
    const names = await taskNames(
      db,
      live.snapshotId,
      workflows.map(({ taskId }) => taskId),
    );
    const schedules = new Map<string, LiveSchedule>();
    for (const { id, name, taskId, producer, overlap } of workflows) {
      let schedule: Cron;
      try {
        schedule = timesOf(producer);
      } catch {
        // It was accepted and cannot be read any more, as in a zone that the runtime has dropped.
        log({ level: "error", msg: "schedule not read", workflow: id });
        continue;
      }
      const target = { id: taskId, name: names.get(taskId) ?? taskId };
      schedules.set(id, { schedule, overlap, facts: { name, target } });
    }
    return schedules;
  });
