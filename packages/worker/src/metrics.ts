import { createPrometheus, type Outcome } from "./prometheus.js";

/** Worker-wide totals. Preserve the inclusive failure and cancellation counts in stats(). */
export class Metrics {
  readonly stats = {
    active: 0,
    opened: 0,
    closed: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    timeouts: 0,
    expired: 0,
    elapsedMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    cleanupFailures: 0,
    capacityRejections: 0,
    workerAuthFailures: 0,
    providerAuthFailures: 0,
    lastProviderAuthFailure: 0,
    lastSuccess: 0,
    retries: { validation: 0, batch: 0, missing: 0, provider: 0, compaction: 0 },
  };
  readonly exporter;

  constructor(enabled: boolean) {
    if (enabled) this.exporter = createPrometheus(this.stats);
  }

  /** Each prompt contributes exactly one outcome and one monotonic latency sample. */
  finish(outcome: Outcome, started: number) {
    const elapsed = performance.now() - started;
    const { stats } = this;
    stats.elapsedMs += elapsed;
    if (outcome === "success") {
      stats.completed++;
      stats.lastSuccess = Date.now() / 1000;
    } else {
      stats.failed++;
      if (outcome === "cancelled" || outcome === "timeout") stats.cancelled++;
      if (outcome === "timeout") stats.timeouts++;
    }
    this.exporter?.observe(outcome, elapsed / 1000);
  }
}
