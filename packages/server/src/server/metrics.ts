import { Registry } from "@prometheus-io/client";

import { codes, type Engine } from "@quasit/core";
import type { InferenceDriver } from "@quasit/driver-inference";

import { inferenceMetrics } from "../engine/inference-metrics.js";
import { code } from "../triggers/poll.js";

import { type ServerInstruments, serverInstruments } from "./instruments.js";
import { stage } from "./stages.js";

/** What one tick of a polled trigger did, as its log line says. */
export type PollOutcome = "items" | "empty" | "failed" | "cancelled" | "skipped_polling" | "skipped_running";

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
  const instruments = serverInstruments(registers);
  const { polls } = instruments;
  return {
    registry,
    counted: engine => countedEngine(engine, instruments),
    poll: (workflow, outcome) => {
      polls.inc({ workflow, outcome });
    },
  };
}

function countedEngine(engine: Engine, instruments: ServerInstruments): Engine {
  const { runs, durations, refusals } = instruments;
  const start: Engine["start"] = async (task, input, options) => {
    if (options?.record === false) {
      return engine.start(task, input, options);
    }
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

/** Set up the metrics, or close what start-up has opened and reject. */
export function metricsOrRelease(
  engine: Engine,
  inference: { stats?: InferenceDriver["stats"] },
  release: () => Promise<void>,
) {
  return stage("The metrics could not be set up", () => measured(engine, inference)).catch(async (error: unknown) => {
    await release();
    throw error;
  });
}
