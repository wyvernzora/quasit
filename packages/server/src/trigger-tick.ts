import { codes, type Engine, type Json, RunError, type RunHandle, type TriggerStore } from "@quasit/core";

import { code, pollSource } from "./trigger-poll.js";
import type { ServerTrigger } from "./triggers.js";

/** One log line. It names the trigger and never holds a payload, an item, a cursor or a setting. */
export type LogEntry = Readonly<Record<string, string | number>>;

export interface TickContext {
  readonly engine: Engine;
  readonly store: TriggerStore;
  /** Never throws. */
  readonly log: (entry: LogEntry) => void;
  /** Keeps a promise that never rejects until it settles, so shutdown can wait for it. */
  readonly track: (work: Promise<void>) => void;
  /** Aborts at shutdown, which cancels the polls in flight. */
  readonly signal: AbortSignal;
}

/**
 * Return the tick for one trigger. A tick is skipped while the trigger's previous poll is in flight, and, unless the
 * trigger allows overlap, while a run it started is active. Either lasts until its execution has stopped, even after a
 * timeout settled its result. Otherwise it polls with the stored cursor, stores the new state and starts one run of the
 * workflow when the poll returned items.
 */
export function triggerTick(trigger: ServerTrigger, { engine, store, log, track, signal }: TickContext) {
  const { id } = trigger;
  let polling = false;
  let running = 0;
  /** Start one run with the items. Resolves with whether the engine admitted it. */
  async function launch(items: Json[]) {
    let handle: RunHandle;
    try {
      handle = await engine.start(trigger.workflow, { items });
    } catch (error) {
      const runId = error instanceof RunError ? { runId: error.runId } : {};
      log({ level: "error", msg: "run refused", trigger: id, ...runId, error: code(error) });
      return false;
    }
    const { runId } = handle;
    running++;
    log({ level: "info", msg: "run started", trigger: id, runId });
    // The run holds the trigger until its execution has stopped. The outcome is logged as soon as it is known.
    track(
      handle.settled.then(() => {
        running--;
      }),
    );
    const finished = handle.result.then(() => "succeeded", code);
    track(
      finished.then(outcome => {
        const level = outcome === "succeeded" ? "info" : "error";
        log({ level, msg: "run finished", trigger: id, runId, outcome });
      }),
    );
    return true;
  }
  async function tick() {
    const previous = (await store.get(id))?.cursor;
    const { polled, settled } = await pollSource(engine, trigger, previous, signal);
    try {
      const polledAt = Date.now();
      // Shutdown cancelled the poll. That is no failure of the source, so its state is left as it was.
      if ("error" in polled && polled.error === codes.cancelled && signal.aborted) {
        log({ level: "info", msg: "poll cancelled", trigger: id });
        return;
      }
      if ("error" in polled) {
        await store.set(id, { ...(previous !== undefined && { cursor: previous }), polledAt, error: polled.error });
        log({ level: "error", msg: "poll failed", trigger: id, error: polled.error });
        return;
      }
      // Store the cursor before the run starts, so the next poll continues after these items whatever an admitted run
      // does. A refused run never started, so the previous cursor goes back and the next poll can return them again.
      const cursor = polled.cursor !== undefined ? polled.cursor : previous;
      await store.set(id, { ...(cursor !== undefined && { cursor }), polledAt });
      if (polled.items.length && !(await launch(polled.items)))
        await store.set(id, { ...(previous !== undefined && { cursor: previous }), polledAt });
    } finally {
      // The poll holds the trigger until the source's execution has stopped.
      await settled;
    }
  }
  return () => {
    if (polling || (!trigger.overlap && running)) {
      log({ level: "info", msg: "tick skipped", trigger: id, reason: polling ? "polling" : "running" });
      return;
    }
    polling = true;
    // A store that fails ends the tick like a failed poll, and the run it would have preceded never starts.
    const ticked = tick().catch(() => {
      log({ level: "error", msg: "poll failed", trigger: id, error: codes.internal });
    });
    track(
      ticked.finally(() => {
        polling = false;
      }),
    );
  };
}
