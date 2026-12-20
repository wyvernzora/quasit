import type { BoundCell, BoundTool } from "./bind-tools.js";
import type { Contract } from "./cell.js";
import { codes, QuasitError } from "./errors.js";
import type { JsonObject } from "./json.js";
import { snapshotJson } from "./snapshot-json.js";

type InvokeChild = (child: BoundCell, input: JsonObject) => Promise<JsonObject>;

/** A fresh projection prevents target bindings or executable callbacks reaching the runtime. */
function describe([name, target]: [string, BoundTool]): Contract {
  const { description, input, output } = "cell" in target ? target.cell.manifest : target.tool.contract;
  return structuredClone({ name, description, input, output });
}

/** Identity and grants come from the closure. No caller-controlled field selects a principal. */
export function dispatcher(bindings: BoundCell["bindings"], signal: AbortSignal, invoke: InvokeChild) {
  const pending = new Set<Promise<JsonObject>>();

  function checkActive() {
    if (signal.aborted) throw new QuasitError(codes.cancelled, "Invocation cancelled");
  }

  async function dispatch(alias: string, args: JsonObject) {
    const target = bindings.get(alias);
    if (!target || signal.aborted) throw new QuasitError(codes.tool, "Tool not granted: " + alias);
    const input = snapshotJson(args);
    checkActive();
    if ("cell" in target) {
      let result: JsonObject;
      try {
        result = await invoke(target, input);
      } catch (error) {
        checkActive();
        // Runtime diagnostics and causes belong to the host, never the calling cell.
        const code = error instanceof QuasitError ? error.code : codes.internal;
        throw new QuasitError(code, "Cell failed: " + alias);
      }
      checkActive();
      return result;
    }
    if (!target.input(input)) throw new QuasitError(codes.invalid, "Invalid arguments for " + alias);
    let result: JsonObject;
    try {
      result = await target.tool.execute(input, signal);
    } catch {
      checkActive();
      throw new QuasitError(codes.tool, "Tool failed: " + alias);
    }
    checkActive();
    const output = snapshotJson(result);
    if (!target.output(output)) throw new QuasitError(codes.invalid, "Invalid result from " + alias);
    return output;
  }

  function call(alias: string, args: JsonObject) {
    const task = dispatch(alias, args);
    pending.add(task);
    const release = () => {
      pending.delete(task);
    };
    void task.then(release, release);
    return task;
  }

  return { tools: Array.from(bindings, describe), call, drain: () => Promise.allSettled(pending) };
}
