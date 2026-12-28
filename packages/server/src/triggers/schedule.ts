import { named, type TickContext, triggerRuns } from "./run.js";
import type { ScheduleTrigger } from "./server-trigger.js";

/**
 * Fire the trigger once for `scheduledAt`: ask for one run with that time as the only item, unless the guard a polled
 * tick shares holds the workflow. That is `polling` while a poll it made under its previous trigger is in flight, until
 * the source's execution has stopped, or `running` while a run it started is active and the trigger allows no overlap.
 * Resolves once the run is admitted or refused.
 */
export function scheduleTick(trigger: ScheduleTrigger, context: TickContext) {
  const runs = triggerRuns(trigger, context);
  const state = context.state(trigger.id);
  return (scheduledAt: Date) =>
    state.polling
      ? ("polling" as const)
      : !trigger.overlap && runs.active()
        ? ("running" as const)
        : runs.launch([{ scheduledAt: scheduledAt.toISOString() }]);
}

/**
 * Start one run of the workflow's task at each time the trigger's expression names after now, with that time as the only
 * item. A time that falls while the guard of `scheduleTick` holds the workflow is skipped. A timer that wakes after
 * several due times fires once, for the latest, and the trigger waits for the next time after that. Returns what stops
 * it and `next`, the time it fires next in milliseconds since the Unix epoch.
 */
export function startSchedule(trigger: ScheduleTrigger, context: TickContext) {
  const { schedule } = trigger;
  const tick = scheduleTick(trigger, context);
  let timer: NodeJS.Timeout | undefined;
  let next = schedule.nextRun(new Date());
  function fire(scheduledAt: Date) {
    const started = tick(scheduledAt);
    if (typeof started === "string") {
      context.log({ level: "info", msg: "tick skipped", ...named(trigger), reason: started });
      return;
    }
    context.track(started.then(() => undefined));
  }
  // A Node timer counts on a monotonic clock, which stands still while the machine is suspended and does not follow a
  // step of the wall clock. Each wait is therefore at most a minute, and every wake reads the wall clock again.
  function arm() {
    if (next) {
      timer = setTimeout(wake, Math.min(next.getTime() - Date.now(), 60_000));
    }
  }
  function wake() {
    const now = Date.now();
    if (!next || next.getTime() > now) {
      arm();
      return;
    }
    // Each time is computed from the one before it, never from the moment the timer woke. The loop walks every missed
    // time, which for an every-minute expression costs about a second per month of stall.
    let due = next;
    for (let later = schedule.nextRun(due); later && later.getTime() <= now; later = schedule.nextRun(due)) {
      due = later;
    }
    next = schedule.nextRun(due);
    // Armed before the run is asked for, so a log sink that stops the trigger meanwhile clears this timer too.
    arm();
    fire(due);
  }
  arm();
  return {
    next: () => next?.getTime(),
    stop: () => {
      clearTimeout(timer);
    },
  };
}
