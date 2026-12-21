import type { BoundTask } from "./bind-tools.js";
import type { Execution } from "./task-driver.js";
import { dispatcher } from "./dispatch.js";
import type { InvokeOptions, EngineOptions } from "./engine.js";
import { codes, QuasitError } from "./errors.js";
import type { Invocation } from "./invocation.js";
import type { JsonObject } from "./json.js";
import { notify } from "./notify.js";
import type { RunBudget } from "./run-budget.js";
import type { InvocationTrace } from "./record-invocation.js";
import { snapshotJson } from "./snapshot-json.js";

export async function executeTask(
  resolved: BoundTask,
  input: JsonObject,
  options: InvokeOptions,
  onCleanupError: EngineOptions["onCleanupError"],
  budget: RunBudget,
  trace?: InvocationTrace,
): Promise<JsonObject> {
  const {
    driver,
    task: { artifact, manifest },
  } = resolved;
  const { deadline } = budget;
  const calls = dispatcher(
    resolved.bindings,
    budget,
    options.onUncertainEffect,
    (target, args, child, nested) => executeTask(target, args, options, onCleanupError, child, nested),
    trace,
  );
  let execution: Execution | undefined;
  let disposed = false;
  try {
    if (!resolved.input(input)) throw new QuasitError(codes.invalid, "Invalid input for " + manifest.name);
    const invocation: Invocation = {
      signal: deadline.signal,
      get limits() {
        return Object.freeze(budget.remaining());
      },
      tools: calls.tools,
      call: calls.call,
      ...(trace?.recordMessage && {
        recordMessage(message) {
          if (!disposed && !deadline.signal.aborted) trace.recordMessage?.(message);
        },
      }),
      reserveModelRequest: () => {
        budget.reserveModelRequest();
      },
      emit(event) {
        if (disposed || (deadline.signal.aborted && event.type !== "usage")) return;
        trace?.emit(event);
        if (event.type === "usage") {
          try {
            budget.usage(event.usage);
          } finally {
            notify(options.onEvent, { type: "usage", usage: { ...event.usage } });
          }
          return;
        }
        if (event.type === "progress") budget.charge("maxBytes", Buffer.byteLength(event.text));
        notify(options.onEvent, event);
      },
    };
    deadline.check();
    const { name, description, input: inputSchema, output: outputSchema } = manifest;
    const contract = { name, description, input: inputSchema, output: outputSchema };
    execution = await driver.open(artifact, contract, invocation);
    // Time spent opening, for example waiting for a free session, does not count against the task's own timeout.
    deadline.restart();
    deadline.check();
    const result = await execution.run(input);
    deadline.check();
    const output = snapshotJson(result);
    budget.charge("maxBytes", output.bytes);
    if (!resolved.output(output.data)) throw new QuasitError(codes.invalid, "Invalid output for " + name);
    deadline.check();
    deadline.finish({ value: output.data });
    return output.data;
  } catch (error) {
    deadline.check();
    const failure =
      error instanceof QuasitError
        ? error
        : new QuasitError(codes.internal, "Task invocation failed", { cause: error });
    deadline.finish({ error: failure });
    throw failure;
  } finally {
    await calls.drain();
    try {
      await execution?.dispose();
    } catch (error) {
      notify(onCleanupError, error);
    } finally {
      // A cancelled provider may account for its last request while the session closes.
      disposed = true;
    }
  }
}
