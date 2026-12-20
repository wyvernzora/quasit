import type { CellCatalog } from "./cell-catalog.js";
import type { CellRevision } from "./cell.js";
import { codes, QuasitError } from "./errors.js";

function freeze(value: unknown): void {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) freeze(child);
}

/** The host may replace entries between runs. Each snapshot owns its copies. */
export function inMemoryCatalog(cells: readonly CellRevision[]): CellCatalog {
  return {
    snapshot() {
      const result = new Map<string, CellRevision>();
      for (const cell of structuredClone(cells)) {
        const { name } = cell.manifest;
        if (result.has(name)) return Promise.reject(new QuasitError(codes.invalid, "Duplicate cell: " + name));
        freeze(cell);
        result.set(name, cell);
      }
      return Promise.resolve(result);
    },
  };
}
