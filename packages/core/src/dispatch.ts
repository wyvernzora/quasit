import type { BoundCell, BoundTool } from "./bind-tools.js";
import type { Contract } from "./cell.js";
import type { InvokeOptions } from "./engine.js";
import { codes, QuasitError } from "./errors.js";
import type { JsonObject } from "./json.js";
import { executeHost } from "./execute-host.js";
import type { InvocationTrace } from "./record-invocation.js";
import { failureCode } from "./run-error.js";
import type { RunBudget } from "./run-budget.js";
import { snapshotJson, type Snapshot } from "./snapshot-json.js";

type InvokeChild = (
  child: BoundCell,
  input: JsonObject,
  scope: RunBudget,
  trace?: InvocationTrace,
) => Promise<JsonObject>;

/** A fresh projection prevents target bindings or executable callbacks reaching the runtime. */
function describe([name, target]: [string, BoundTool]): Contract {
  const { description, input, output } = "cell" in target ? target.cell.manifest : target.tool.contract;
  return structuredClone({ name, description, input, output });
}

/** Identity and grants come from the closure. No caller-controlled field selects a principal. */
export function dispatcher(
  bindings: BoundCell["bindings"],
  budget: RunBudget,
  onUncertainEffect: InvokeOptions["onUncertainEffect"],
  invoke: InvokeChild,
  trace?: InvocationTrace,
) {
  const pending = new Set<Promise<JsonObject>>();
  const { deadline } = budget;
  const { signal } = deadline;

  async function runChild(target: BoundCell, input: Snapshot, scope: RunBudget) {
    scope.charge("maxBytes", input.bytes);
    const run = (nested?: InvocationTrace) => invoke(target, input.data, scope, nested);
    return trace ? trace.child(target, input.data, run) : run();
  }

  async function dispatch(alias: string, args: JsonObject) {
    const target = bindings.get(alias);
    if (!target || signal.aborted) throw new QuasitError(codes.tool, "Tool not granted: " + alias);
    const release = budget.reserveCall();
    let delegated = false;
    try {
      const input = snapshotJson(args);
      deadline.check();
      if ("cell" in target) {
        let result: JsonObject;
        try {
          const scope = budget.child(target.cell.manifest.limits);
          // Trace through disposal. Only delivery to the parent races the deadline.
          const work = runChild(target, input, scope).finally(release);
          delegated = true;
          void track(work);
          result = await scope.deadline.observe(work);
        } catch (error) {
          deadline.check();
          const code = failureCode(error);
          throw new QuasitError(code, "Cell failed: " + alias);
        }
        deadline.check();
        return result;
      }
      budget.charge("maxBytes", input.bytes);
      const run = () => executeHost(alias, target, input.data, budget, onUncertainEffect);
      const output = await (trace ? trace.child(target, input.data, run) : run());
      deadline.check();
      return output;
    } finally {
      if (!delegated) release();
    }
  }

  function track(task: Promise<JsonObject>) {
    pending.add(task);
    const release = () => {
      pending.delete(task);
    };
    void task.then(release, release);
    return task;
  }

  return {
    tools: Array.from(bindings, describe),
    call: (alias: string, args: JsonObject) => track(dispatch(alias, args)),
    drain: () => Promise.allSettled(pending),
  };
}
