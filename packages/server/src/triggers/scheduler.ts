import type { Engine, TriggerStore } from "@quasit/core";

import { failureNotifier, type Notifier } from "../runs/failure-notifier.js";
import { pendingWork } from "../server/pending-work.js";
import type { PollOutcome } from "../server/metrics.js";

import { type Requested, requestedTicks } from "./request.js";
import type { LogEntry } from "./run.js";
import { beginTrigger, keptTriggers, type RunningTrigger } from "./running.js";
import { triggerStates } from "./state.js";
import type { ServerTrigger } from "./server-trigger.js";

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

export interface SchedulerHost {
  readonly engine: Engine;
  readonly store: TriggerStore;
  readonly log: (entry: LogEntry) => void;
  readonly notifier?: Notifier;
  readonly poll?: (workflow: string, outcome: PollOutcome) => void;
}

/**
 * Start every trigger: a polled one as `startPolling` does, a schedule at the times its expression names. Their failures
 * are reported through `notifier`, which the host shares with every other run it starts. Without one, nothing is
 * reported. Each tick of a polled trigger is counted through `poll`, by the workflow's ID.
 */
export function startScheduler(host: SchedulerHost, triggers: readonly ServerTrigger[]): Scheduler {
  const { engine, store, log, notifier, poll = () => undefined } = host;
  const pending = pendingWork();
  const { track } = pending;
  const reporter = notifier ?? failureNotifier(engine, () => undefined, log, track);
  const shared = { engine, store, log, track, notifier: reporter, poll, state: triggerStates() };
  const requested = requestedTicks(shared);
  const begin = (trigger: ServerTrigger) => beginTrigger(shared, trigger);
  let running: Map<string, RunningTrigger> | undefined = new Map(triggers.map(t => [t.id, begin(t)]));
  return {
    replace(next, idle = []) {
      if (!running) {
        return;
      }
      requested.replace([...next, ...idle]);
      running = keptTriggers(running, next);
      for (const trigger of next) {
        if (!running.has(trigger.id)) {
          running.set(trigger.id, begin(trigger));
        }
      }
    },
    next: id => running?.get(id)?.next(),
    request: trigger => (running ? requested.request(trigger) : "closed"),
    async stop() {
      for (const { stop } of running?.values() ?? []) {
        stop();
      }
      requested.stop();
      running = undefined;
      await pending.drain();
    },
  };
}
