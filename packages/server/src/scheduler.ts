import { isDeepStrictEqual } from "node:util";

import type { Engine, TriggerStore } from "@quasit/core";

import { failureNotifier, type Notifier } from "./failure-notifier.js";
import { pendingWork } from "./pending-work.js";
import type { PollOutcome } from "./server-metrics.js";
import { type LogEntry, replaced, type TickContext } from "./trigger-run.js";
import { startSchedule } from "./trigger-schedule.js";
import { triggerStates } from "./trigger-state.js";
import { triggerTick } from "./trigger-tick.js";
import type { PolledTrigger, ServerTrigger } from "./triggers.js";

export interface Scheduler {
  /**
   * Run these triggers in place of the current ones. A trigger whose ID and configuration are unchanged keeps running as
   * it was, its timers and its poll in flight included, under the name it is given now. Every other current trigger
   * stops: its timers stop and its poll in flight is cancelled, even one whose source has already returned, so it starts
   * no run and leaves the trigger's state as it was before the tick. The runs they started go on and are still waited
   * for. Each new trigger starts as at start. One that keeps its ID keeps its overlap state, so it neither overlaps a
   * run nor polls beside a poll from before. After `stop` it does nothing.
   */
  replace(triggers: readonly ServerTrigger[]): void;
  /**
   * Fire no further tick and cancel the polls in flight. Resolves once every poll and run already started has been
   * observed to the end. The notifications are the notifier's to drain.
   */
  stop(): Promise<void>;
}

/**
 * Poll at start and then every interval, measured between tick starts. Missed ticks are not replayed. The first tick
 * waits for a zero-delay timer, so a caller that stops the scheduler in the turn that started it polls nothing.
 */
function startPolling(trigger: PolledTrigger, context: TickContext) {
  const tick = triggerTick(trigger, context);
  let interval: NodeJS.Timeout | undefined;
  const start = setTimeout(() => {
    tick();
    interval = setInterval(tick, trigger.everyMs);
  }, 0);
  return () => {
    clearTimeout(start);
    clearInterval(interval);
  };
}

/**
 * Start every trigger: a polled one as above, a schedule at the times its expression names. Their failures are reported
 * through `notifier`, which the host shares with every other run it starts. Without one, nothing is reported. Each tick
 * of a polled trigger is counted through `poll`, by the workflow's ID.
 */
export function startScheduler(
  engine: Engine,
  triggers: readonly ServerTrigger[],
  store: TriggerStore,
  log: (entry: LogEntry) => void,
  notifier?: Notifier,
  poll: (workflow: string, outcome: PollOutcome) => void = () => undefined,
): Scheduler {
  const pending = pendingWork();
  const { track } = pending;
  const reporter = notifier ?? failureNotifier(engine, () => undefined, log, track);
  const shared = { engine, store, log, track, notifier: reporter, poll, state: triggerStates() };
  /**
   * Start one trigger, and return what stops it. Every run is refused once the server closes, so a poll still in flight
   * could only claim items that cannot run. A replaced trigger is not polled again, so its poll in flight is cancelled
   * too, and the engine that is still open must not start a run of it, so the abort says which.
   */
  function begin(trigger: ServerTrigger) {
    const cancel = new AbortController();
    const context = { ...shared, signal: cancel.signal };
    const stopTrigger = "schedule" in trigger ? startSchedule(trigger, context) : startPolling(trigger, context);
    return {
      trigger,
      stop: (reason?: typeof replaced) => {
        cancel.abort(reason);
        stopTrigger();
      },
    };
  }
  let running: Map<string, ReturnType<typeof begin>> | undefined = new Map(triggers.map(t => [t.id, begin(t)]));
  return {
    replace(next) {
      if (!running) return;
      const kept = new Map<string, ReturnType<typeof begin>>();
      for (const trigger of next) {
        const current = running.get(trigger.id);
        if (!current || !isDeepStrictEqual(current.trigger.config, trigger.config)) continue;
        current.trigger.name = trigger.name;
        kept.set(trigger.id, current);
        running.delete(trigger.id);
      }
      for (const { stop } of running.values()) stop(replaced);
      running = kept;
      for (const trigger of next) if (!kept.has(trigger.id)) running.set(trigger.id, begin(trigger));
    },
    async stop() {
      for (const { stop } of running?.values() ?? []) stop();
      running = undefined;
      await pending.drain();
    },
  };
}
