import { codes, QuasitError } from "./errors.js";
import type { HistoryOptions } from "./history.js";
import type { RunReader } from "./run-store.js";

/** Hand this capability to inspection clients. The underlying store is privileged. */
export function runReader(store?: RunReader, canRead?: HistoryOptions["canRead"]): RunReader {
  function allowed(id: string) {
    try {
      return canRead?.(id) === true;
    } catch {
      return false;
    }
  }
  return {
    async *list() {
      if (!store || !canRead) return;
      try {
        for await (const summary of store.list()) {
          const { runId, cell, startedAt, status } = summary;
          if (allowed(runId)) yield { runId, cell, startedAt, status };
        }
      } catch {
        throw new QuasitError(codes.unavailable, "History unavailable");
      }
    },
    async read(runId) {
      if (!store || !allowed(runId)) return undefined;
      try {
        const trace = await store.read(runId);
        return trace?.runId === runId && allowed(runId) ? trace : undefined;
      } catch {
        if (!allowed(runId)) return undefined;
        throw new QuasitError(codes.unavailable, "History unavailable");
      }
    },
  };
}
