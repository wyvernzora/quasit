import { Counter, Gauge, type Registry } from "@prometheus-io/client";

import type { InferenceDriver } from "@quasit/driver-inference";

type Stats = ReturnType<InferenceDriver["stats"]>;

/** Each counter of the driver's `stats()`, under its exported name and in base units. */
const counters: readonly (readonly [string, string, (stats: Stats) => number])[] = [
  ["quasit_inference_sessions_opened_total", "Inference sessions opened.", stats => stats.opened],
  ["quasit_inference_prompts_completed_total", "Inference prompts that succeeded.", stats => stats.completed],
  [
    "quasit_inference_prompts_failed_total",
    "Inference prompts that failed, including those cancelled or timed out.",
    stats => stats.failed,
  ],
  [
    "quasit_inference_prompts_cancelled_total",
    "Inference prompts that were cancelled or timed out, also counted as failed.",
    stats => stats.cancelled,
  ],
  [
    "quasit_inference_prompt_seconds_total",
    "Time spent in inference prompts, summed over every prompt.",
    stats => stats.elapsedMs / 1000,
  ],
];

/**
 * Read the inference driver's `stats()` at each scrape, which copies its counters and starts nothing: no session, no
 * model request and no credential refresh. A driver without `stats`, as a host may pass, exports none of these.
 */
export function inferenceMetrics(registry: Registry, driver: { stats?: InferenceDriver["stats"] }) {
  const { stats } = driver;
  if (!stats) {
    return;
  }
  const read = () => stats.call(driver);
  const registers = [registry];
  new Gauge({
    name: "quasit_inference_sessions_active",
    help: "Inference sessions that are opening, active or idle.",
    registers,
    collect() {
      this.set(read().active);
    },
  });
  new Gauge({
    name: "quasit_inference_sessions_waiting",
    help: "Inference session requests waiting for a free session.",
    registers,
    collect() {
      this.set(read().waiting);
    },
  });
  for (const [name, help, value] of counters) {
    new Counter({
      name,
      help,
      registers,
      collect() {
        // A counter cannot be set, so each scrape replaces the value with the driver's own total.
        this.reset();
        this.inc(value(read()));
      },
    });
  }
}
