import type { Engine, TriggerStore } from "@quasit/core";

import { type LogEntry, triggerTick } from "./trigger-tick.js";
import type { ServerTrigger } from "./triggers.js";

export interface Scheduler {
  /**
   * Fire no further tick and cancel the polls in flight. Resolves once every poll and run already started has been
   * observed to the end.
   */
  stop(): Promise<void>;
}

/**
 * Poll each trigger at start and then every interval, measured between tick starts. Missed ticks are not replayed. The
 * first tick waits for a zero-delay timer, so a caller that stops the scheduler in the turn that started it polls
 * nothing.
 */
export function startScheduler(
  engine: Engine,
  triggers: readonly ServerTrigger[],
  store: TriggerStore,
  sink: (entry: LogEntry) => unknown,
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
  const intervals: NodeJS.Timeout[] = [];
  const starts = triggers.map(trigger => {
    const tick = triggerTick(trigger, { engine, store, log, track, signal: shutdown.signal });
    return setTimeout(() => {
      tick();
      intervals.push(setInterval(tick, trigger.everyMs));
    }, 0);
  });
  return {
    async stop() {
      shutdown.abort();
      for (const timer of starts) clearTimeout(timer);
      for (const timer of intervals) clearInterval(timer);
      while (pending.size) await Promise.all(pending);
    },
  };
}
