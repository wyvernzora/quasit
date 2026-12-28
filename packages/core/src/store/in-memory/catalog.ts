import type { TaskCatalog } from "../../task/catalog.js";
import type { TaskRevision } from "../../task/manifest.js";
import { codes, QuasitError } from "../../errors.js";

function freeze(value: unknown): void {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) {
    return;
  }
  Object.freeze(value);
  for (const child of Object.values(value)) {
    freeze(child);
  }
}

/** The host may replace entries between runs. Each snapshot owns its copies and names `commit` when given one. */
export function inMemoryCatalog(tasks: readonly TaskRevision[], commit?: string): TaskCatalog {
  return {
    snapshot() {
      const result = new Map<string, TaskRevision>();
      for (const task of structuredClone(tasks)) {
        const { name } = task.manifest;
        if (result.has(name)) {
          return Promise.reject(new QuasitError(codes.invalid, "Duplicate task: " + name));
        }
        freeze(task);
        result.set(name, task);
      }
      return Promise.resolve(commit === undefined ? { tasks: result } : { tasks: result, commit });
    },
  };
}
