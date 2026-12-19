import { Counter, Gauge, Histogram, Registry, type PrometheusContentType } from "@prometheus-io/client";

import type { Metrics } from "./metrics.js";

const outcomes = ["success", "error", "cancelled", "timeout"] as const;
export type Outcome = (typeof outcomes)[number];

/** A private registry keeps embedded workers independent even when they share a process. */
export function createPrometheus(stats: Metrics["stats"]) {
  const registry = new Registry<PrometheusContentType>();
  const registers = [registry];

  function gauge(name: string, help: string, read: () => number) {
    new Gauge({
      name,
      help,
      registers,
      collect() {
        this.set(read());
      },
    });
  }

  // Rebuild each counter from the same cumulative totals used by stats() at scrape time.
  function counter(name: string, help: string, read: () => number) {
    new Counter({
      name,
      help,
      registers,
      collect() {
        this.reset();
        this.inc(read());
      },
    });
  }

  gauge("quasit_active_sessions", "Opening, running and idle sessions.", () => stats.active);
  gauge(
    "quasit_last_successful_prompt_timestamp_seconds",
    "Last prompt success in Unix seconds, or zero.",
    () => stats.lastSuccess,
  );
  gauge(
    "quasit_last_provider_auth_failure_timestamp_seconds",
    "Last provider authentication failure in Unix seconds, or zero.",
    () => stats.lastProviderAuthFailure,
  );
  counter("quasit_sessions_opened_total", "Sessions opened.", () => stats.opened);
  counter("quasit_sessions_closed_total", "Sessions closed.", () => stats.closed);
  counter("quasit_sessions_expired_total", "Idle sessions expired.", () => stats.expired);
  counter("quasit_input_tokens_total", "Input tokens including cache reads and writes.", () => stats.inputTokens);
  counter("quasit_output_tokens_total", "Output tokens including reasoning.", () => stats.outputTokens);
  counter("quasit_capacity_rejections_total", "Session opens rejected at capacity.", () => stats.capacityRejections);
  counter("quasit_cleanup_failures_total", "Failed session disposals.", () => stats.cleanupFailures);
  counter("quasit_worker_auth_failures_total", "Rejected worker credentials.", () => stats.workerAuthFailures);
  counter(
    "quasit_provider_auth_failures_total",
    "Prompts with a provider authentication failure.",
    () => stats.providerAuthFailures,
  );
  const reasons = Object.keys(stats.retries) as (keyof typeof stats.retries)[];
  new Counter({
    name: "quasit_retries_total",
    help: "Retries and compactions by reason.",
    labelNames: ["reason"],
    registers,
    collect() {
      this.reset();
      for (const reason of reasons) this.inc({ reason }, stats.retries[reason]);
    },
  });
  const prompts = new Counter({
    name: "quasit_prompts_total",
    help: "Finished prompts by outcome.",
    labelNames: ["outcome"],
    registers,
  });
  const duration = new Histogram({
    name: "quasit_prompt_duration_seconds",
    help: "Elapsed time for a prompt including tools, retries and compaction.",
    labelNames: ["outcome"],
    buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600, 1800],
    registers,
  });
  for (const outcome of outcomes) {
    prompts.inc({ outcome }, 0);
    duration.zero({ outcome });
  }

  function observe(outcome: Outcome, seconds: number) {
    prompts.inc({ outcome });
    duration.observe({ outcome }, seconds);
  }
  return { registry, observe };
}
