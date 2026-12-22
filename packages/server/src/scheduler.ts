import type { Engine, TriggerStore } from "@quasit/core";

import { failureNotifier, type Notifier } from "./failure-notifier.js";
import { pendingWork } from "./pending-work.js";
import type { PollOutcome } from "./server-metrics.js";
import type { LogEntry, TickContext } from "./trigger-run.js";
import { startSchedule } from "./trigger-schedule.js";
import { triggerStates } from "./trigger-state.js";
import { triggerTick } from "./trigger-tick.js";
import type { PolledTrigger, ServerTrigger } from "./triggers.js";

export interface Scheduler {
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
  // Every run is refused once the server closes, so a poll still in flight could only claim items that cannot run.
  const shutdown = new AbortController();
  const { track } = pending;
  const context = {
    engine,
    store,
    log,
    track,
    signal: shutdown.signal,
    notifier: notifier ?? failureNotifier(engine, undefined, log, track),
    poll,
    state: triggerStates(),
  };
  const stops = triggers.map(trigger =>
    "schedule" in trigger ? startSchedule(trigger, context) : startPolling(trigger, context),
  );
  return {
    async stop() {
      shutdown.abort();
      for (const stopTrigger of stops) stopTrigger();
      await pending.drain();
    },
  };
}
