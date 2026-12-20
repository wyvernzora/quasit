import type { TaskRevision } from "./task.js";

/** One lookup table per run. Nested calls resolve against the same pinned revisions. */
export interface TaskCatalog {
  snapshot(): Promise<ReadonlyMap<string, TaskRevision>>;
}
