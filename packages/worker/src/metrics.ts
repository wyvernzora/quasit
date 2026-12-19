/**
 * Create worker-wide counters. Active counts sessions, including pending opens.
 * Completed and failed count prompts, with cancelled prompts included in failed.
 */
export const createMetrics = () => ({
  active: 0,
  opened: 0,
  closed: 0,
  completed: 0,
  failed: 0,
  cancelled: 0,
  expired: 0,
  elapsedMs: 0,
  inputTokens: 0,
  outputTokens: 0,
  cleanupFailures: 0,
  retries: { validation: 0, batch: 0, missing: 0, provider: 0, compaction: 0 },
});
export type Metrics = ReturnType<typeof createMetrics>;
