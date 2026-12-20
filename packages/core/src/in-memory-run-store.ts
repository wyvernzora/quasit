import { codes, QuasitError } from "./errors.js";
import type { RunStore } from "./run-store.js";
import type { RunEvent, RunSummary } from "./run-trace.js";

interface StoredRun {
  summary: RunSummary;
  events: RunEvent[];
}

/** Commit each write synchronously so concurrent appends retain submission order. */
export function inMemoryRunStore(): RunStore {
  const runs = new Map<string, StoredRun>();
  return {
    create({ runId, cell, startedAt }) {
      if (runs.has(runId)) return Promise.reject(new QuasitError(codes.invalid, "Duplicate run"));
      const summary: RunSummary = { runId, cell, startedAt, status: "running" };
      runs.set(runId, { summary, events: [] });
      return Promise.resolve();
    },
    append(runId, event) {
      const run = runs.get(runId);
      if (run?.summary.status !== "running")
        return Promise.reject(new QuasitError(codes.invalid, "Run is missing or ended"));
      run.events.push(structuredClone(event));
      if (event.type === "ended") run.summary = { ...run.summary, status: event.status };
      return Promise.resolve();
    },
    async *list() {
      for (const run of runs.values()) yield Promise.resolve({ ...run.summary });
    },
    read(runId) {
      const run = runs.get(runId);
      return Promise.resolve(run && { ...run.summary, events: structuredClone(run.events) });
    },
  };
}
