import type { BoundTask, BoundTool } from "./bind-tools.js";
import type { InvokeOptions } from "./engine.js";
import { codes, QuasitError } from "./errors.js";
import type { Invocation } from "./invocation.js";
import type { JsonObject } from "./json.js";
import { executeHost } from "./execute-host.js";
import type { InvocationTrace } from "./record-invocation.js";
import { failureCode } from "./run-error.js";
import type { RunBudget } from "./run-budget.js";
import { snapshotJson, type Snapshot } from "./snapshot-json.js";

type InvokeChild = (
  child: BoundTask,
  input: JsonObject,
  scope: RunBudget,
  trace?: InvocationTrace,
) => Promise<JsonObject>;

/** A fresh projection prevents target bindings or executable callbacks reaching the runtime. */
function describe([name, target]: [string, BoundTool]): Invocation["tools"][number] {
  const { description, input, output } = "task" in target ? target.task.manifest : target.tool.contract;
  const foreign = !("task" in target) && target.tool.schemaTier === "foreign" && { schemaTier: "foreign" as const };
  return structuredClone({ name, description, input, output, ...foreign });
}

/** Identity and grants come from the closure. No caller-controlled field selects a principal. */
export function dispatcher(
  bindings: BoundTask["bindings"],
  budget: RunBudget,
  onUncertainEffect: InvokeOptions["onUncertainEffect"],
  invoke: InvokeChild,
  trace?: InvocationTrace,
) {
  const pending = new Set<Promise<JsonObject>>();
  const { deadline } = budget;
  const { signal } = deadline;

  async function runChild(target: BoundTask, input: Snapshot, scope: RunBudget) {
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
      if ("task" in target) {
        let result: JsonObject;
        try {
          const scope = budget.child(target.task.manifest.limits);
          // Trace through disposal. Only delivery to the parent races the deadline.
          const work = runChild(target, input, scope).finally(release);
          delegated = true;
          void track(work);
          result = await scope.deadline.observe(work);
        } catch (error) {
          deadline.check();
          const code = failureCode(error);
          throw new QuasitError(code, "Task failed: " + alias);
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

  function track(call: Promise<JsonObject>) {
    pending.add(call);
    const release = () => {
      pending.delete(call);
    };
    void call.then(release, release);
    return call;
  }

  return {
    tools: Array.from(bindings, describe),
    call: (alias: string, args: JsonObject) => track(dispatch(alias, args)),
    drain: () => Promise.allSettled(pending),
  };
}
