import type { BoundCell } from "./bind-tools.js";
import type { Execution } from "./cell-runtime.js";
import { dispatcher } from "./dispatch.js";
import type { InvokeOptions, EngineOptions } from "./engine.js";
import { codes, QuasitError } from "./errors.js";
import type { Invocation } from "./invocation.js";
import type { JsonObject } from "./json.js";
import { notify } from "./notify.js";
import type { RunBudget } from "./run-budget.js";
import { snapshotJson, type Snapshot } from "./snapshot-json.js";

export async function executeCell(
  resolved: BoundCell,
  input: Snapshot,
  options: InvokeOptions,
  onCleanupError: EngineOptions["onCleanupError"],
  budget: RunBudget,
): Promise<JsonObject> {
  const {
    runtime,
    cell: { artifact, manifest },
  } = resolved;
  const { deadline } = budget;
  const calls = dispatcher(resolved.bindings, budget, options.onUncertainEffect, (target, args, child) =>
    executeCell(target, args, options, onCleanupError, child),
  );
  let execution: Execution | undefined;
  let disposed = false;
  try {
    budget.charge("maxBytes", input.bytes);
    if (!resolved.input(input.data)) throw new QuasitError(codes.invalid, "Invalid input for " + manifest.name);
    const invocation: Invocation = {
      signal: deadline.signal,
      get limits() {
        return Object.freeze(budget.remaining());
      },
      tools: calls.tools,
      call: calls.call,
      reserveModelRequest: () => {
        budget.reserveModelRequest();
      },
      emit(event) {
        if (disposed || (deadline.signal.aborted && event.type !== "usage")) return;
        if (event.type === "usage") {
          try {
            budget.usage(event.usage);
          } finally {
            notify(options.onEvent, event);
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
    execution = await runtime.open(artifact, contract, invocation);
    deadline.check();
    const result = await execution.run(input.data);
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
        : new QuasitError(codes.internal, "Cell invocation failed", { cause: error });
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
