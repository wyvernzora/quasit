import type { RunEvent, RunHeader, RunSummary, RunTrace } from "./run-trace.js";

/** Give inspection clients only this read capability. Reads never execute a task. */
export interface RunReader {
  list(): AsyncIterable<RunSummary>;
  read(runId: string): Promise<RunTrace | undefined>;
}

/** Reject duplicate IDs and appends to unknown or ended runs. Snapshot values at write time. */
export interface RunStore extends RunReader {
  create(header: RunHeader): Promise<void>;
  append(runId: string, event: RunEvent): Promise<void>;
}
