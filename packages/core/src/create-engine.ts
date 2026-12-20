import { bindTools, hostRegistry } from "./bind-tools.js";
import type { Engine, EngineOptions, InvokeOptions } from "./engine.js";
import { codes, QuasitError } from "./errors.js";
import { executeCell } from "./execute-cell.js";
import type { JsonObject } from "./json.js";
import { limitsFor } from "./limits.js";
import { resolveCell } from "./resolve-cell.js";
import { RunBudget } from "./run-budget.js";
import { snapshotJson } from "./snapshot-json.js";

/** Embed one independently drainable supervisor with an explicit catalog and runtime registry. */
export function createEngine({ cells, runtimes, tools, policy, onCleanupError, limits }: EngineOptions): Engine {
  const registry = new Map(Object.entries(runtimes));
  const hosts = hostRegistry(tools ?? []);
  const ceilings = limitsFor(limits);
  const active = new Set<Promise<void>>();
  const shutdown = new AbortController();
  let closing: Promise<void> | undefined;

  async function run(name: string, input: JsonObject, request: InvokeOptions, budget: RunBudget) {
    try {
      budget.deadline.check();
      const data = snapshotJson(input);
      const snapshot = await cells.snapshot();
      budget.deadline.check();
      const resolve = (id: string, revision?: string) => resolveCell(snapshot, registry, id, revision);
      const root = resolve(name, request.revision);
      budget.tighten(root.cell.manifest.limits);
      const resolved = bindTools(root, { cells: snapshot, hosts, resolve, policy });
      return await executeCell(resolved, data, request, onCleanupError, budget);
    } catch (error) {
      if (error instanceof QuasitError) throw error;
      throw new QuasitError(codes.internal, "Cell invocation failed", { cause: error });
    } finally {
      budget.deadline.finish();
    }
  }

  async function invoke(name: string, input: JsonObject, options: InvokeOptions = {}) {
    if (closing) throw new QuasitError(codes.closed, "Engine closed");
    // Reserve admission before calling any host code, including the catalog.
    const done = Promise.withResolvers<undefined>();
    active.add(done.promise);
    const release = () => {
      active.delete(done.promise);
      done.resolve(undefined);
    };
    let outcome;
    try {
      const request = { ...options };
      const signal = request.signal ? AbortSignal.any([request.signal, shutdown.signal]) : shutdown.signal;
      const budget = new RunBudget(ceilings, signal);
      const task = run(name, input, request, budget);
      void task.then(release, release);
      outcome = budget.deadline.observe(task);
    } catch (error) {
      release();
      throw error;
    }
    return outcome;
  }

  async function drain() {
    await Promise.all(active);
    const owned = new Set(registry.values());
    const results = await Promise.allSettled(Array.from(owned, async runtime => runtime.close()));
    const errors = results.filter(result => result.status === "rejected").map(result => result.reason as unknown);
    if (errors.length) throw new AggregateError(errors, "Runtime shutdown failed");
  }

  return {
    invoke,
    close(options) {
      closing ??= drain();
      if (options?.cancel) shutdown.abort();
      return closing;
    },
  };
}
