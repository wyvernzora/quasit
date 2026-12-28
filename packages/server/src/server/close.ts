import type { Engine } from "@quasit/core";

import type { ApiListener } from "../api/listener.js";
import type { ServerNotifier } from "../runs/failure-notifier.js";
import { unbounded } from "../engine/open.js";
import type { Scheduler } from "../triggers/scheduler.js";
import type { LogEntry } from "../triggers/run.js";

import type { HealthCheck } from "./health-check.js";
import type { Server } from "./host.js";
import type { ServerStores } from "./stores.js";
import { stage } from "./stages.js";

/** What an open server holds, in the order shutdown releases it. */
export interface Opened {
  readonly health: HealthCheck;
  readonly api: ApiListener;
  readonly scheduler: Scheduler;
  /** The pull gate of a server that runs a commit. A pull in flight ends before the connections close. */
  readonly gate: { drain(): Promise<void> };
  readonly engine: Engine;
  readonly notifier: ServerNotifier;
  /** Closes every connection built, the ones still held by a run included. */
  readonly connections: { close(): Promise<void> };
  readonly stores: ServerStores;
  /** The token counts the engine's runs handed on, which end before the database closes. */
  readonly tokens: { drain(): Promise<void> };
}

/** The server's `close`: every call returns the same shutdown, and a later call can only shorten the grace. */
export function serverClose(opened: Opened) {
  const { health, api, scheduler, gate, engine, notifier, connections, stores, tokens } = opened;
  const timers = new Set<NodeJS.Timeout>();
  const cancel = () => {
    void engine.close({ cancel: true }).catch(() => undefined);
  };
  let closing: Promise<void> | undefined;
  let drained = false;
  async function shutdown() {
    // Both listeners close before admission stops, so a request is refused rather than answered `closed`.
    const ticks = Promise.all([health.close(), api.close(), scheduler.stop()]);
    try {
      await stage("The engine did not close", () => engine.close());
    } finally {
      // Trigger work can outlast a failed engine close. It ends before the connections close, whatever the engine did.
      await ticks;
      // A pull refused meanwhile hands the notifier its notice before the notifier drains.
      await gate.drain();
      await Promise.all([api.drain(), notifier.drain(), tokens.drain()]);
      drained = true;
      for (const timer of timers) {
        clearTimeout(timer);
      }
      try {
        await stage("The connections did not close", () => connections.close());
      } finally {
        // Last, so every run and notification has recorded its outcome.
        await stage("The database did not close", () => stores.close());
      }
    }
  }
  return ({ graceMs }: { graceMs: number }) => {
    closing ??= shutdown();
    if (drained) {
      return closing;
    }
    if (graceMs > 0) {
      timers.add(setTimeout(cancel, Math.min(graceMs, unbounded)));
    } else {
      cancel();
    }
    return closing;
  };
}

/** Whether the server is closing, which the deployment reads, and its `close`, which says so before it shuts down. */
export function closingFlag() {
  let closing = false;
  return {
    closing: () => closing,
    closeOver: (opened: Opened) => {
      const shut = serverClose(opened);
      return (options: { graceMs: number }) => {
        closing = true;
        return shut(options);
      };
    },
  };
}

export function closeWhenLost(lost: Promise<void>, log: (entry: LogEntry) => void, close: Server["close"]) {
  // Another server may now take the lock and mark this server's runs, so stop at once, without grace.
  return lost.then(() => {
    log({ level: "error", msg: "database lost" });
    void close({ graceMs: 0 }).catch(() => undefined);
  });
}
