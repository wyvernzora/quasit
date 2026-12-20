import { bindRun } from "./discover-tools.js";
import type { Engine, EngineOptions, InvokeOptions, RunResult } from "./engine.js";
import { codes } from "./errors.js";
import { executeTask } from "./execute-task.js";
import type { JsonObject } from "./json.js";
import { limitsFor } from "./limits.js";
import { recordInvocation } from "./record-invocation.js";
import { runReader } from "./run-reader.js";
import { RunWriter } from "./run-writer.js";
import { failureCode, RunError } from "./run-error.js";
import { resolveTask } from "./resolve-task.js";
import { RunBudget } from "./run-budget.js";
import { snapshotJson } from "./snapshot-json.js";
import { toolRegistry } from "./tool-source.js";

/** Embed one independently drainable engine with an explicit catalog and runtime registry. */
export function createEngine({
  tasks,
  runtimes,
  tools,
  sources,
  policy,
  onCleanupError,
  limits,
  history,
}: EngineOptions): Engine {
  const registry = new Map(Object.entries(runtimes));
  const toolset = toolRegistry(tools ?? [], sources ?? []);
  const ceilings = limitsFor(limits);
  const active = new Set<Promise<void>>();
  const shutdown = new AbortController();
  let closing: Promise<void> | undefined;

  async function run(name: string, input: JsonObject, request: InvokeOptions, budget: RunBudget, writer: RunWriter) {
    try {
      budget.deadline.check();
      const { data, bytes } = snapshotJson(input);
      const snapshot = await tasks.snapshot();
      budget.deadline.check();
      const resolve = (id: string, revision?: string) => resolveTask(snapshot, registry, id, revision);
      const root = resolve(name, request.revision);
      writer.create(root.task.manifest.name);
      budget.tighten(root.task.manifest.limits);
      budget.charge("maxBytes", bytes);
      const output = await recordInvocation(writer, root, data, async trace => {
        const resolved = await bindRun(root, { tasks: snapshot, ...toolset, resolve, policy }, budget.deadline);
        return executeTask(resolved, data, request, onCleanupError, budget, trace);
      });
      await writer.end("succeeded");
      return output;
    } catch (error) {
      const code = failureCode(error);
      // Pin preflight failures too, before an interruptible history flush.
      if (!budget.deadline.signal.aborted)
        budget.deadline.finish({ error: new RunError(code, writer.runId, writer.historyIncomplete) });
      await writer.end(code === codes.cancelled ? "cancelled" : "failed", code);
      throw error;
    }
  }

  async function invoke(name: string, input: JsonObject, options: InvokeOptions = {}): Promise<RunResult> {
    const writer = new RunWriter(history);
    const { runId } = writer;
    if (closing) throw new RunError(codes.closed, runId, false);
    // Reserve admission before calling any host code, including the catalog.
    const done = Promise.withResolvers<undefined>();
    active.add(done.promise);
    const release = () => {
      active.delete(done.promise);
      done.resolve(undefined);
    };
    let tracked = false;
    try {
      const request = { ...options };
      const signal = request.signal ? AbortSignal.any([request.signal, shutdown.signal]) : shutdown.signal;
      const budget = new RunBudget(ceilings, signal);
      const running = run(name, input, request, budget, writer);
      void running.then(release, release);
      tracked = true;
      const output = await budget.deadline.observe(running);
      return writer.historyIncomplete ? { runId, output, historyIncomplete: true } : { runId, output };
    } catch (error) {
      if (!tracked) release();
      throw new RunError(failureCode(error), runId, writer.historyIncomplete);
    }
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
    runs: runReader(history?.store, history?.canRead),
    close(options) {
      closing ??= drain();
      if (options?.cancel) shutdown.abort();
      return closing;
    },
  };
}
