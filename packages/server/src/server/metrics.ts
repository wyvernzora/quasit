import { Counter, Histogram, Registry } from "@prometheus-io/client";

import { codes, type Engine } from "@quasit/core";
import type { InferenceDriver } from "@quasit/driver-inference";

import { inferenceMetrics } from "../engine/inference-metrics.js";
import { code } from "../triggers/poll.js";

/** What one tick of a polled trigger did, as its log line says. */
export type PollOutcome = "items" | "empty" | "failed" | "cancelled" | "skipped_polling" | "skipped_running";

/** Upper bounds in seconds, for runs that take from under a second to tens of minutes. */
const runBuckets = [0.1, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1200, 1800, 3600];

export interface ServerMetrics {
  /** The server's own registry. Nothing is registered on the library's global one. */
  readonly registry: Registry;
  /**
   * The engine every starter of the server uses. Only its `start` is wrapped: each run admitted through it is counted
   * once its result is known, and each start it refuses is counted by code. A start without a run record, as a poll is,
   * is not a run and is not counted. Its `invoke` is the engine's own, so a run started that way is not counted; no
   * server code calls it.
   */
  counted(engine: Engine): Engine;
  /** Count one tick of the polled trigger of the workflow with this ID. */
  readonly poll: (workflow: string, outcome: PollOutcome) => void;
}

/**
 * The metrics of one server. Labels hold only task names from the workspace, workflow IDs from the settings, run outcomes
 * and error codes, so their values are bounded and never carry a payload, an item or a message.
 */
export function serverMetrics(): ServerMetrics {
  const registry = new Registry();
  const registers = [registry];
  const runs = new Counter({
    name: "quasit_runs_total",
    help: "Runs that the server started and that have finished, by task and outcome.",
    labelNames: ["task", "outcome"] as const,
    registers,
  });
  const durations = new Histogram({
    name: "quasit_run_duration_seconds",
    help: "Time from asking for a run to its result, for the runs in quasit_runs_total.",
    labelNames: ["task"] as const,
    buckets: runBuckets,
    registers,
  });
  const refusals = new Counter({
    name: "quasit_run_refusals_total",
    help: "Runs that the engine refused to start, by error code.",
    labelNames: ["code"] as const,
    registers,
  });
  const polls = new Counter({
    name: "quasit_trigger_polls_total",
    help: "Ticks of polled triggers, by workflow ID and outcome.",
    labelNames: ["workflow", "outcome"] as const,
    registers,
  });
  function counted(engine: Engine): Engine {
    const start: Engine["start"] = async (task, input, options) => {
      if (options?.record === false) return engine.start(task, input, options);
      const begun = performance.now();
      let handle;
      try {
        handle = await engine.start(task, input, options);
      } catch (error) {
        refusals.inc({ code: code(error) });
        throw error;
      }
      const failed = (error: unknown) => (code(error) === codes.cancelled ? "cancelled" : "failed");
      // A run that reads its own tasks, as one under an overlay does, has a task name a client chose.
      const label = options?.tasks === undefined ? task : "<overlay>";
      void handle.result
        .then(() => "succeeded", failed)
        .then(outcome => {
          runs.inc({ task: label, outcome });
          durations.observe({ task: label }, (performance.now() - begun) / 1000);
        });
      return handle;
    };
    return { ...engine, start };
  }
  return {
    registry,
    counted,
    poll: (workflow, outcome) => {
      polls.inc({ workflow, outcome });
    },
  };
}

/**
 * The server's metrics, with the driver's `stats` among them, and the engine that counts its runs. Any failure is
 * replaced by a plain error, so start-up logs it by its stage and never with a message that a driver's getter wrote.
 */
export function measured(engine: Engine, inference: { stats?: InferenceDriver["stats"] }) {
  try {
    const metrics = serverMetrics();
    inferenceMetrics(metrics.registry, inference);
    // Every run the server starts, whoever asks for it, goes through the one counted engine.
    return { metrics, counted: metrics.counted(engine) };
  } catch (cause) {
    throw new Error("The metrics could not be set up", { cause });
  }
}
