import type { BoundCell } from "./bind-tools.js";
import { dispatcher } from "./dispatch.js";
import type { Execution } from "./cell-runtime.js";
import type { InvokeOptions, EngineOptions } from "./engine.js";
import { codes, QuasitError } from "./errors.js";
import type { Invocation } from "./invocation.js";
import type { JsonObject } from "./json.js";
import { snapshotJson } from "./snapshot-json.js";

const defaults = {
  timeoutMs: 1800000,
  maxDepth: 16,
  maxConcurrency: 8,
  maxToolCalls: 128,
  maxModelRequests: 64,
  maxTokens: 1000000,
  maxBytes: 1048576,
};

// A diagnostic observer cannot turn a completed operation into a failed one.
function notify<T>(observer: ((value: T) => unknown) | undefined, value: T) {
  try {
    void Promise.resolve(observer?.(value)).catch(() => undefined);
  } catch {
    // Synchronous observers have the same isolation as asynchronous ones.
  }
}

export async function executeCell(
  resolved: BoundCell,
  input: JsonObject,
  options: InvokeOptions,
  onCleanupError: EngineOptions["onCleanupError"],
): Promise<{ output: JsonObject }> {
  const {
    runtime,
    cell: { artifact, manifest },
  } = resolved;
  if (!resolved.input(input)) throw new QuasitError(codes.invalid, "Invalid input for " + manifest.name);
  const scope = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, scope.signal]) : scope.signal;
  function checkActive() {
    if (signal.aborted) throw new QuasitError(codes.cancelled, "Invocation cancelled");
  }
  const calls = dispatcher(resolved.bindings, signal, async (target, args) => {
    const nested = await executeCell(target, args, { ...options, signal }, onCleanupError);
    return nested.output;
  });
  const invocation: Invocation = {
    signal,
    limits: Object.freeze({ ...defaults, ...manifest.limits }),
    tools: calls.tools,
    call: calls.call,
    emit(event) {
      if (!signal.aborted) notify(options.onEvent, event);
    },
  };
  let execution: Execution | undefined;
  try {
    checkActive();
    const { name, description, input: inputSchema, output: outputSchema } = manifest;
    const contract = { name, description, input: inputSchema, output: outputSchema };
    execution = await runtime.open(artifact, contract, invocation);
    checkActive();
    const result = await execution.run(input);
    checkActive();
    const output = snapshotJson(result);
    if (!resolved.output(output)) throw new QuasitError(codes.invalid, "Invalid output for " + name);
    return { output };
  } catch (error) {
    checkActive();
    throw error;
  } finally {
    scope.abort();
    await calls.drain();
    try {
      await execution?.dispose();
    } catch (error) {
      notify(onCleanupError, error);
    }
  }
}
