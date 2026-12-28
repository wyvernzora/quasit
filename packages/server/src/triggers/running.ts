import { isDeepStrictEqual } from "node:util";

import { startPolling } from "./polling.js";
import { replaced, type TickContext } from "./run.js";
import { startSchedule } from "./schedule.js";
import type { ServerTrigger } from "./server-trigger.js";

/** What every trigger of a scheduler shares: everything a tick reads but its signal and origin. */
export type SchedulerContext = Omit<TickContext, "signal" | "origin">;

export type RunningTrigger = ReturnType<typeof beginTrigger>;

/**
 * Start one trigger, and return what stops it. Every run is refused once the server closes, so a poll still in flight
 * could only claim items that cannot run. A replaced trigger is not polled again, so its poll in flight is cancelled
 * too, and the engine that is still open must not start a run of it, so the abort says which.
 */
export function beginTrigger(shared: SchedulerContext, trigger: ServerTrigger) {
  const cancel = new AbortController();
  const context = { ...shared, signal: cancel.signal, origin: "trigger" as const };
  const timers = "schedule" in trigger ? startSchedule(trigger, context) : startPolling(trigger, context);
  return {
    trigger,
    next: timers.next,
    stop: (reason?: typeof replaced) => {
      cancel.abort(reason);
      timers.stop();
    },
  };
}

/**
 * The triggers of `running` that `next` keeps, those whose ID and configuration are unchanged, under their new name.
 * Every other one stops.
 */
export function keptTriggers(running: Map<string, RunningTrigger>, next: readonly ServerTrigger[]) {
  const kept = new Map<string, RunningTrigger>();
  for (const trigger of next) {
    const current = running.get(trigger.id);
    if (!current || !isDeepStrictEqual(current.trigger.config, trigger.config)) {
      continue;
    }
    current.trigger.name = trigger.name;
    kept.set(trigger.id, current);
    running.delete(trigger.id);
  }
  for (const { stop } of running.values()) {
    stop(replaced);
  }
  return kept;
}
