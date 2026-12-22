import { type Engine, type Json, RunError, type RunHandle, type TriggerStore } from "@quasit/core";

import type { Notifier } from "./failure-notifier.js";
import type { PollOutcome } from "./server-metrics.js";
import { code } from "./trigger-poll.js";
import type { TriggerState } from "./trigger-state.js";

/** One log line. It names the trigger and never holds a payload, an item, a cursor or a setting. */
export type LogEntry = Readonly<Record<string, string | number | boolean>>;

/** The abort reason of a trigger whose set was replaced, which tells a replacement from a shutdown. */
export const replaced = "replaced";

export interface TickContext {
  readonly engine: Engine;
  readonly store: TriggerStore;
  /** Never throws. */
  readonly log: (entry: LogEntry) => void;
  /** Keeps a promise that never rejects until it settles, so shutdown can wait for it. */
  readonly track: (work: Promise<void>) => void;
  /**
   * Aborts when the trigger stops, at shutdown or when its set is replaced, which cancels its polls in flight. A
   * replacement aborts it with `replaced` as the reason.
   */
  readonly signal: AbortSignal;
  readonly notifier: Notifier;
  /** Counts each tick of a polled trigger once, by what it did. */
  readonly poll: (trigger: string, outcome: PollOutcome) => void;
  /** The state of the trigger with this ID, the same object for every call with the ID. */
  readonly state: (id: string) => TriggerState;
}

/**
 * Start runs of one trigger's workflow and log their outcomes. A run counts as active from the moment it is asked for
 * until its execution has stopped, even after a timeout settled its result. A refused run never counted. A failed run
 * is notified, and so is the first refusal after an admitted run or start-up, because a refused batch comes back on
 * every tick.
 */
export function triggerRuns(id: string, workflow: string, { engine, log, track, notifier, state }: TickContext) {
  const own = state(id);
  /** Start one run with the items. Resolves with whether the engine admitted it, and never rejects. */
  async function launch(items: Json[]) {
    let handle: RunHandle;
    own.running++;
    try {
      handle = await engine.start(workflow, { items });
    } catch (error) {
      own.running--;
      const runId = error instanceof RunError ? { runId: error.runId } : {};
      log({ level: "error", msg: "run refused", trigger: id, ...runId, error: code(error) });
      if (!own.refusing) notifier.send({ event: "run refused", workflow, trigger: id, ...runId, code: code(error) });
      own.refusing = true;
      return false;
    }
    own.refusing = false;
    const { runId } = handle;
    log({ level: "info", msg: "run started", trigger: id, runId });
    // The run holds the trigger until its execution has stopped. The outcome is logged as soon as it is known.
    track(
      handle.settled.then(() => {
        own.running--;
      }),
    );
    const finished = handle.result.then(() => "succeeded", code);
    track(
      finished.then(outcome => {
        const level = outcome === "succeeded" ? "info" : "error";
        log({ level, msg: "run finished", trigger: id, runId, outcome });
      }),
    );
    notifier.watch(workflow, handle);
    return true;
  }
  return { launch, active: () => own.running > 0 };
}
