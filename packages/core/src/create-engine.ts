import { bindTools, hostRegistry } from "./bind-tools.js";
import type { Engine, EngineOptions, InvokeOptions } from "./engine.js";
import { codes, QuasitError } from "./errors.js";
import { executeCell } from "./execute-cell.js";
import type { JsonObject } from "./json.js";
import { resolveCell } from "./resolve-cell.js";
import { snapshotJson } from "./snapshot-json.js";

/** Embed one independently drainable supervisor with an explicit catalog and runtime registry. */
export function createEngine({ cells, runtimes, tools, policy, onCleanupError }: EngineOptions): Engine {
  const registry = new Map(Object.entries(runtimes));
  const hosts = hostRegistry(tools ?? []);
  const active = new Set<Promise<void>>();
  let closing: Promise<void> | undefined;

  async function invoke(name: string, input: JsonObject, options: InvokeOptions = {}) {
    if (closing) throw new QuasitError(codes.closed, "Engine closed");
    // Reserve admission before calling any host code, including the catalog.
    const done = Promise.withResolvers<undefined>();
    active.add(done.promise);
    try {
      const request = { ...options };
      const data = snapshotJson(input);
      const snapshot = await cells.snapshot();
      const resolve = (id: string, revision?: string) => resolveCell(snapshot, registry, id, revision);
      const resolved = bindTools(resolve(name, request.revision), { cells: snapshot, hosts, resolve, policy });
      return await executeCell(resolved, data, request, onCleanupError);
    } catch (error) {
      if (error instanceof QuasitError) throw error;
      throw new QuasitError(codes.internal, "Cell invocation failed", { cause: error });
    } finally {
      active.delete(done.promise);
      done.resolve(undefined);
    }
  }

  async function drain() {
    await Promise.all(active);
    const owned = new Set(registry.values());
    const results = await Promise.allSettled(Array.from(owned, async runtime => runtime.close()));
    const errors = results.filter(result => result.status === "rejected").map(result => result.reason as unknown);
    if (errors.length) throw new AggregateError(errors, "Runtime shutdown failed");
  }

  return { invoke, close: () => (closing ??= drain()) };
}
