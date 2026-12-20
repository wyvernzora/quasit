import type { RunSummary } from "./run-trace.js";

/** A reader can yield a full trace wherever a summary is expected. Keep payloads out of listings. */
export function runSummary({ runId, cell, startedAt, status }: RunSummary): RunSummary {
  return { runId, cell, startedAt, status };
}
