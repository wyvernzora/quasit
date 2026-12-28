import type { TaskRevision } from "./manifest.js";

/** The tasks of one snapshot, and the commit they were read at when the catalog reads from one. */
export interface TaskSnapshot {
  readonly tasks: ReadonlyMap<string, TaskRevision>;
  /** The hexadecimal object name of the commit. */
  readonly commit?: string;
  /** The hexadecimal SHA-256 digest of the changes the tasks were read under, when they were read under some. */
  readonly overlayDigest?: string;
}

/** One lookup table per run. Nested calls resolve against the same pinned revisions. */
export interface TaskCatalog {
  snapshot(): Promise<TaskSnapshot>;
}
