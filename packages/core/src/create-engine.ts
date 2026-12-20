import { Admission } from "./admission.js";
import { bindRun } from "./discover-tools.js";
import type { Engine, EngineOptions, InvokeOptions, RunHandle, RunResult } from "./engine.js";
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

/** Embed one independently drainable engine with an explicit catalog and driver registry. */
export function createEngine({
  tasks,
  drivers,
  tools,
  sources,
  policy,
  onCleanupError,
  limits,
  history,
}: EngineOptions): Engine {
  const registry = new Map(Object.entries(drivers));
  const toolset = toolRegistry(tools ?? [], sources ?? []);
  const ceilings = limitsFor(limits);
  const admission = new Admission([...registry.values()]);

  async function run(
    name: string,
    input: JsonObject,
    request: InvokeOptions,
    budget: RunBudget,
    writer: RunWriter,
    admitted: PromiseWithResolvers<undefined>,
  ) {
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
      // Admit only once a permitted reader can find the header.
      await writer.ready();
      budget.deadline.check();
      admitted.resolve(undefined);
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

  function start(name: string, input: JsonObject, options: InvokeOptions = {}): Promise<RunHandle> {
    const writer = new RunWriter(history);
    const { runId } = writer;
    const admitted = Promise.withResolvers<undefined>();
    const result = (async (): Promise<RunResult> => {
      // Reserve admission before calling any host code, including the catalog.
      const release = admission.reserve();
      if (!release) throw new RunError(codes.closed, runId, false);
      let tracked = false;
      try {
        const request = { ...options };
        const signal = request.signal ? AbortSignal.any([request.signal, admission.signal]) : admission.signal;
        const budget = new RunBudget(ceilings, signal);
        const running = run(name, input, request, budget, writer, admitted);
        void running.then(release, release);
        tracked = true;
        const output = await budget.deadline.observe(running);
        return writer.historyIncomplete ? { runId, output, historyIncomplete: true } : { runId, output };
      } catch (error) {
        if (!tracked) release();
        throw new RunError(failureCode(error), runId, writer.historyIncomplete);
      }
    })();
    // The race observes `result`, so a host that drops it never sees an unhandled rejection.
    return Promise.race([admitted.promise, result]).then(() => ({ runId, result }));
  }

  return {
    start,
    invoke: async (name, input, options) => (await start(name, input, options)).result,
    runs: runReader(history?.store, history?.canRead),
    close: options => admission.close(options?.cancel),
  };
}
