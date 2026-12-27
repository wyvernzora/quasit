import { isDeepStrictEqual } from "node:util";

import type { Engine, TriggerStore } from "@quasit/core";

import { failureNotifier, type Notifier } from "./failure-notifier.js";
import { pendingWork } from "./pending-work.js";
import type { PollOutcome } from "./server-metrics.js";
import { startPolling } from "./trigger-polling.js";
import { type Requested, requestedTicks } from "./trigger-request.js";
import { type LogEntry, replaced } from "./trigger-run.js";
import { startSchedule } from "./trigger-schedule.js";
import { triggerStates } from "./trigger-state.js";
import type { ServerTrigger } from "./triggers.js";

export interface Scheduler {
  /**
   * Run these triggers in place of the current ones. A trigger whose ID and configuration are unchanged keeps running as
   * it was, its timers and its poll in flight included, under the name it is given now. Every other current trigger
   * stops: its timers stop and its poll in flight is cancelled, even one whose source has already returned, so it starts
   * no run and leaves the trigger's state as it was before the tick. The runs they started go on and are still waited
   * for. Each new trigger starts as at start. One that keeps its ID keeps its overlap state, so it neither overlaps a
   * run nor ticks beside a poll from before. A requested tick is cancelled too, unless `triggers` or `idle`, those
   * of the workflows switched off, hold its trigger unchanged. After `stop` it does nothing.
   */
  replace(triggers: readonly ServerTrigger[], idle?: readonly ServerTrigger[]): void;
  /** Tick it once now, timer or none, moving no timer: `running` where its timer would skip, `closed` after `stop`. */
  request(trigger: ServerTrigger): Promise<Requested> | "running" | "closed";
  /**
   * When the trigger of the workflow with this ID ticks next, in milliseconds since the Unix epoch, as its timer holds
   * it, or undefined when no trigger with the ID runs or it will not tick again. After `stop`, undefined.
   */
  next(id: string): number | undefined;
  /**
   * Fire no further tick and cancel the polls in flight. Resolves once every poll and run already started has been
   * observed to the end. The notifications are the notifier's to drain.
   */
  stop(): Promise<void>;
}

/**
 * Start every trigger: a polled one as `startPolling` does, a schedule at the times its expression names. Their failures
 * are reported through `notifier`, which the host shares with every other run it starts. Without one, nothing is
 * reported. Each tick of a polled trigger is counted through `poll`, by the workflow's ID.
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
  const requested = requestedTicks(shared);
  /**
   * Start one trigger, and return what stops it. Every run is refused once the server closes, so a poll still in flight
   * could only claim items that cannot run. A replaced trigger is not polled again, so its poll in flight is cancelled
   * too, and the engine that is still open must not start a run of it, so the abort says which.
   */
  function begin(trigger: ServerTrigger) {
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
  let running: Map<string, ReturnType<typeof begin>> | undefined = new Map(triggers.map(t => [t.id, begin(t)]));
  return {
    replace(next, idle = []) {
      if (!running) return;
      requested.replace([...next, ...idle]);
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
    next: id => running?.get(id)?.next(),
    request: trigger => (running ? requested.request(trigger) : "closed"),
    async stop() {
      for (const { stop } of running?.values() ?? []) stop();
      requested.stop();
      running = undefined;
      await pending.drain();
    },
  };
}
