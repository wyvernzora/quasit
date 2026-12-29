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

/**
 * Own copies, which the runs of one snapshot share. A task that nests too deeply to copy is refused; one that cannot be
 * copied for another reason, such as an artifact that holds a function, fails with the copy's own error.
 */
function copyTasks(tasks: readonly TaskRevision[]) {
  try {
    const copies = structuredClone(tasks);
    freeze(copies);
    return copies;
  } catch (error) {
    throw error instanceof RangeError ? new QuasitError(codes.invalid, "Invalid tasks") : error;
  }
}

/** The host may replace entries between runs. Each snapshot owns its copies and names `commit` when given one. */
export function inMemoryCatalog(tasks: readonly TaskRevision[], commit?: string): TaskCatalog {
  return {
    snapshot() {
      const result = new Map<string, TaskRevision>();
      for (const task of copyTasks(tasks)) {
        const { name } = task.manifest;
        if (result.has(name)) {
          return Promise.reject(new QuasitError(codes.invalid, "Duplicate task: " + name));
        }
        result.set(name, task);
      }
      return Promise.resolve(commit === undefined ? { tasks: result } : { tasks: result, commit });
    },
  };
}
