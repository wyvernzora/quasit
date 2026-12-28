import { type Engine, type Json, RunError, type RunHandle, type RunOrigin, type TriggerStore } from "@quasit/core";

import type { Notifier } from "../runs/failure-notifier.js";
import type { PollOutcome } from "../server/metrics.js";

import { code } from "./poll.js";
import type { TriggerState } from "./state.js";
import type { ServerTrigger } from "./server-trigger.js";

/** One log line. It names the workflow and never holds a payload, an item, a cursor or a setting. */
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
  /** Counts each tick of a polled trigger once, by the workflow's ID and what it did. */
  readonly poll: (workflow: string, outcome: PollOutcome) => void;
  /** The state of the workflow with this ID, the same object for every call with the ID. */
  readonly state: (id: string) => TriggerState;
  /** What each run records as having started it: `trigger` for the timer's ticks, `request` for a tick asked for. */
  readonly origin: Extract<RunOrigin, "trigger" | "request">;
}

/** What starting one run came to: the run the engine admitted, or what it refused the run with. */
export type Launched = { runId: string } | { refused: unknown };

/** What every line and notice about a workflow's trigger names: the workflow's ID and its name now. */
export function named(trigger: ServerTrigger) {
  return { workflow: trigger.id, name: trigger.name };
}

/**
 * Start runs of one workflow's task with its fixed input and the items, and log their outcomes. A run counts as active
 * from the moment it is asked for until its execution has stopped, even after a timeout settled its result. A refused
 * run never counted. A failed run is notified, and so is the first refusal after an admitted run or start-up, because a
 * refused batch comes back on every tick.
 */
export function triggerRuns(trigger: ServerTrigger, { engine, log, track, notifier, state, origin }: TickContext) {
  const { id, task } = trigger;
  const own = state(id);
  /** Start one run with the items. Resolves with the run the engine admitted or its refusal, and never rejects. */
  async function launch(items: Json[]): Promise<Launched> {
    let handle: RunHandle;
    own.running++;
    // The name when the run starts, which its header keeps after a rename.
    const workflow = { id, name: trigger.name };
    try {
      handle = await engine.start(task, { ...trigger.input, items }, { workflow, origin });
    } catch (error) {
      own.running--;
      const runId = error instanceof RunError ? { runId: error.runId } : {};
      log({ level: "error", msg: "run refused", ...named(trigger), ...runId, error: code(error) });
      if (!own.refusing) {
        notifier.send({ event: "run refused", task, ...named(trigger), ...runId, code: code(error) });
      }
      own.refusing = true;
      return { refused: error };
    }
    own.refusing = false;
    const { runId } = handle;
    log({ level: "info", msg: "run started", ...named(trigger), runId });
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
        log({ level, msg: "run finished", ...named(trigger), runId, outcome });
      }),
    );
    notifier.watch(task, handle, workflow);
    return { runId };
  }
  return { launch, active: () => own.running > 0 };
}
