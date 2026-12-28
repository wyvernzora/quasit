import type { RunEvent, RunHeader, RunSummary, RunTrace } from "../history/trace.js";

/** Give inspection clients only this read capability. Reads never execute a task. */
export interface RunReader {
  list(): AsyncIterable<RunSummary>;
  read(runId: string): Promise<RunTrace | undefined>;
}

/** Reject duplicate IDs and appends to unknown or ended runs. Snapshot values at write time. */
export interface RunStore extends RunReader {
  create(header: RunHeader): Promise<void>;
  append(runId: string, event: RunEvent): Promise<void>;
  /**
   * Mark every run without an outcome as interrupted and return the runs newly marked.
   * The caller guarantees that no other process or store instance holds a writer for an unfinished run:
   * call it once at start-up, before admitting work.
   * Each run is returned at most once, by the call that marks it, also across instances over the same data.
   * A crash or error after a run is marked but before the caller acts on the result loses its report.
   * If a run cannot be loaded, the call rejects and marks nothing.
   * A marked run lists and reads as `interrupted`, keeps its events and rejects appends.
   * Ended runs are untouched. No event is added to the trace.
   */
  interruptUnfinished(): Promise<readonly RunSummary[]>;
}
