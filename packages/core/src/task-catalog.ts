import type { TaskRevision } from "./task.js";

/** The tasks of one snapshot, and the commit they were read at when the catalog reads from one. */
export interface TaskSnapshot {
  readonly tasks: ReadonlyMap<string, TaskRevision>;
  /** The hexadecimal object name of the commit. */
  readonly commit?: string;
}

/** One lookup table per run. Nested calls resolve against the same pinned revisions. */
export interface TaskCatalog {
  snapshot(): Promise<TaskSnapshot>;
}
