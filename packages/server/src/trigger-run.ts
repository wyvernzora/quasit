import { type Engine, type Json, RunError, type RunHandle, type TriggerStore } from "@quasit/core";

import { code } from "./trigger-poll.js";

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
 * Start runs of one trigger's workflow and log their outcomes. A run counts as active from the moment it is asked for
 * until its execution has stopped, even after a timeout settled its result. A refused run never counted.
 */
export function triggerRuns(id: string, workflow: string, { engine, log, track }: TickContext) {
  let running = 0;
  /** Start one run with the items. Resolves with whether the engine admitted it, and never rejects. */
  async function launch(items: Json[]) {
    let handle: RunHandle;
    running++;
    try {
      handle = await engine.start(workflow, { items });
    } catch (error) {
      running--;
      const runId = error instanceof RunError ? { runId: error.runId } : {};
      log({ level: "error", msg: "run refused", trigger: id, ...runId, error: code(error) });
      return false;
    }
    const { runId } = handle;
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
  return { launch, active: () => running > 0 };
}
