import type { Engine, RunSummary, TriggerStore } from "@quasit/core";

import { failureNotifier } from "./failure-notifier.js";
import type { LogEntry, TickContext } from "./trigger-run.js";
import { startSchedule } from "./trigger-schedule.js";
import { triggerTick } from "./trigger-tick.js";
import type { PolledTrigger, ServerTrigger } from "./triggers.js";

/** Where failures are reported. Without a task, nothing is. */
export interface Failures {
  /** The workspace's `onFailure` task. */
  readonly task?: string | undefined;
  /** The runs that start-up marked as interrupted. Each is reported before any trigger starts. */
  readonly interrupted?: readonly RunSummary[];
}

export interface Scheduler {
  /**
   * Fire no further tick and cancel the polls in flight. Resolves once every poll, run and notification already started
   * has been observed to the end.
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
 * through one notifier.
 */
export function startScheduler(
  engine: Engine,
  triggers: readonly ServerTrigger[],
  store: TriggerStore,
  sink: (entry: LogEntry) => unknown,
  failures: Failures = {},
): Scheduler {
  const pending = new Set<Promise<void>>();
  // Every run is refused once the server closes, so a poll still in flight could only claim items that cannot run.
  const shutdown = new AbortController();
  const log = (entry: LogEntry) => {
    try {
      void Promise.resolve(sink(entry)).catch(() => undefined);
    } catch {
      // A sink that throws or rejects must not stop the scheduler.
    }
  };
  const track = (work: Promise<void>) => {
    pending.add(work);
    void work.then(() => pending.delete(work));
  };
  const notifier = failureNotifier(engine, failures.task, log, track);
  for (const { task, runId } of failures.interrupted ?? [])
    notifier.send({ event: "run interrupted", workflow: task, runId });
  const context = { engine, store, log, track, signal: shutdown.signal, notifier };
  const stops = triggers.map(trigger =>
    "schedule" in trigger ? startSchedule(trigger, context) : startPolling(trigger, context),
  );
  return {
    async stop() {
      shutdown.abort();
      for (const stopTrigger of stops) stopTrigger();
      while (pending.size) await Promise.all(pending);
    },
  };
}
