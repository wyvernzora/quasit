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
   * Stop the current triggers and start these in their place, each as at start. The timers of the old ones stop and
   * their polls in flight are cancelled, even one whose source has already returned: it starts no run and leaves the
   * trigger's state as it was before the tick. The runs they started go on and are still waited for. A trigger that
   * keeps its ID keeps its state, so it neither overlaps a run nor polls beside a poll from before. After `stop` it does
   * nothing.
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
 * of a polled trigger is counted through `poll`.
 */
export function startScheduler(
  engine: Engine,
  triggers: readonly ServerTrigger[],
  store: TriggerStore,
  log: (entry: LogEntry) => void,
  notifier?: Notifier,
  poll: (trigger: string, outcome: PollOutcome) => void = () => undefined,
): Scheduler {
  const pending = pendingWork();
  const { track } = pending;
  const shared = {
    engine,
    store,
    log,
    track,
    notifier: notifier ?? failureNotifier(engine, undefined, log, track),
    poll,
    state: triggerStates(),
  };
  /** Start a set of triggers, and return what stops them. */
  function begin(set: readonly ServerTrigger[]) {
    // Every run is refused once the server closes, so a poll still in flight could only claim items that cannot run.
    // A replaced trigger is not polled again, so its poll in flight is cancelled too, and the engine that is still open
    // must not start a run of it, so the abort says which.
    const cancel = new AbortController();
    const context = { ...shared, signal: cancel.signal };
    const stops = set.map(trigger =>
      "schedule" in trigger ? startSchedule(trigger, context) : startPolling(trigger, context),
    );
    return (reason?: typeof replaced) => {
      cancel.abort(reason);
      for (const stopTrigger of stops) stopTrigger();
    };
  }
  let current: ((reason?: typeof replaced) => void) | undefined = begin(triggers);
  return {
    replace(next) {
      if (!current) return;
      current(replaced);
      current = begin(next);
    },
    async stop() {
      current?.();
      current = undefined;
      await pending.drain();
    },
  };
}
