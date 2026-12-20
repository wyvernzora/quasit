import type { CellRevision } from "./cell.js";

/** One lookup table per run. Nested calls resolve against the same pinned revisions. */
export interface CellCatalog {
  snapshot(): Promise<ReadonlyMap<string, CellRevision>>;
}
