/* eslint-disable max-lines -- Within the 250 lines that lint allows once the package is held to the code standard. */

import { bindRun } from "../tools/discover.js";
import { codes } from "../errors.js";
import { executeTask } from "../invocation/execute.js";
import type { JsonObject } from "../json.js";
import { ceilingsOf } from "../budget/limits.js";
import { recordInvocation } from "../history/record.js";
import { runReader } from "../history/reader.js";
import { RunWriter } from "../history/writer.js";
import { resolveTask } from "../task/resolve.js";
import { RunBudget } from "../budget/run.js";
import { snapshotJson } from "../snapshot-json.js";
import type { TaskDriver } from "../task/driver.js";
import type { TaskLimits } from "../task/manifest.js";

import { engineTools, readOptions } from "./run-setup.js";
import { failureCode, RunError } from "./run-error.js";
import type { Engine, EngineOptions, InvokeOptions, RunHandle, RunResult } from "./interface.js";
import { Admission } from "./admission.js";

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
  const toolsFor = engineTools(tools ?? [], sources ?? []);
  const ceilings = ceilingsOf(limits);
  const admission = new Admission([...registry.values()]);
  const engine: EngineContext = { tasks, registry, toolsFor, policy, onCleanupError, ceilings, admission, history };

  function start(name: string, input: JsonObject, options: InvokeOptions = {}): Promise<RunHandle> {
    return startRun(engine, name, input, options);
  }

  return {
    start,
    invoke: async (name, input, options) => (await start(name, input, options)).result,
    runs: runReader(history?.store, history?.canRead),
    close: options => admission.close(options),
  };
}

interface EngineContext {
  readonly tasks: EngineOptions["tasks"];
  readonly registry: ReadonlyMap<string, TaskDriver>;
  readonly toolsFor: ReturnType<typeof engineTools>;
  readonly policy: EngineOptions["policy"];
  readonly onCleanupError: EngineOptions["onCleanupError"];
  readonly ceilings: () => TaskLimits;
  readonly admission: Admission;
  readonly history: EngineOptions["history"];
}

function startRun(engine: EngineContext, name: string, input: JsonObject, options: InvokeOptions): Promise<RunHandle> {
  const { ceilings, admission, history } = engine;
  const writer = new RunWriter(history);
  const { runId } = writer;
  const admitted = Promise.withResolvers<undefined>();
  // Reserve admission before calling any host code, including the catalog and option getters.
  const release = admission.reserve();
  let work: Promise<unknown> = Promise.resolve();
  const result = (async (): Promise<RunResult> => {
    if (!release) {
      throw new RunError(codes.closed, runId, false);
    }
    try {
      const request = writer.follow(readOptions(options));
      const budget = new RunBudget(ceilings(), admission.link(request.signal));
      const running = runRoot(engine, { name, input, request, budget, writer, admitted });
      work = running;
      const output = await budget.deadline.observe(running);
      return writer.historyIncomplete ? { runId, output, historyIncomplete: true } : { runId, output };
    } catch (error) {
      throw new RunError(failureCode(error), runId, writer.historyIncomplete);
    }
  })();
  // The body ran to its first await, so `work` is any started run. Release once it stopped and `result` settled.
  const settled = Promise.allSettled([result, work]).then(() => release?.());
  // The race observes `result`, so a host that drops it never sees an unhandled rejection.
  return Promise.race([admitted.promise, result]).then(() => ({ runId, result, settled }));
}

interface RootRun {
  readonly name: string;
  readonly input: JsonObject;
  readonly request: InvokeOptions;
  readonly budget: RunBudget;
  readonly writer: RunWriter;
  readonly admitted: PromiseWithResolvers<undefined>;
}

async function runRoot(engine: EngineContext, run: RootRun) {
  const { tasks, registry, toolsFor, policy, onCleanupError } = engine;
  const { name, input, request, budget, writer, admitted } = run;
  try {
    budget.deadline.check();
    const { data, bytes } = snapshotJson(input);
    const { modes, ...tools } = toolsFor(request);
    const { tasks: snapshot } = writer.pin(await (request.tasks ?? tasks).snapshot());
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
    const output = await recordInvocation(writer, {
      target: root,
      input: data,
      work: async trace => {
        const resolved = await bindRun(root, { tasks: snapshot, ...tools, modes, resolve, policy }, budget.deadline);
        return executeTask({ resolved, input: data }, { ...request, modes, onCleanupError }, budget, trace);
      },
    });
    await writer.end("succeeded");
    return output;
  } catch (error) {
    const code = failureCode(error);
    // Pin preflight failures too, before an interruptible history flush.
    if (!budget.deadline.signal.aborted) {
      budget.deadline.finish({ error: new RunError(code, writer.runId, writer.historyIncomplete) });
    }
    await writer.end(code === codes.cancelled ? "cancelled" : "failed", code);
    throw error;
  }
}
