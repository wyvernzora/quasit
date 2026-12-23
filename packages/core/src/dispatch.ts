import type { BoundTask, BoundTool } from "./bind-tools.js";
import { CallSlots } from "./call-slots.js";
import type { InvokeOptions } from "./engine.js";
import { codes, QuasitError } from "./errors.js";
import type { Invocation } from "./invocation.js";
import type { JsonObject } from "./json.js";
import { executeHost } from "./execute-host.js";
import { queuedCall } from "./queued-call.js";
import type { InvocationTrace } from "./record-invocation.js";
import { pinCall } from "./pin-input.js";
import { failureCode } from "./run-error.js";
import type { RunBudget } from "./run-budget.js";
import type { Snapshot } from "./snapshot-json.js";

type Recorder = Pick<InvocationTrace, "child">;

type InvokeChild = (
  child: BoundTask,
  input: JsonObject,
  scope: RunBudget,
  trace?: InvocationTrace,
) => Promise<JsonObject>;

/** A fresh projection prevents target bindings or executable callbacks reaching the driver. */
function describe([name, target]: [string, BoundTool]): Invocation["tools"][number] {
  const { description, input, output } = "task" in target ? target.task.manifest : target.tool.contract;
  const foreign = !("task" in target) && target.tool.schemaTier === "foreign" && { schemaTier: "foreign" as const };
  return structuredClone({ name, description, input: target.pin?.input ?? input, output, ...foreign });
}

/** Identity and grants come from the closure. No caller-controlled field selects a principal. */
export function dispatcher(
  bindings: BoundTask["bindings"],
  budget: RunBudget,
  onUncertainEffect: InvokeOptions["onUncertainEffect"],
  invoke: InvokeChild,
  trace?: InvocationTrace,
) {
  const pending = new Set<Promise<unknown>>();
  const { deadline } = budget;
  const { signal } = deadline;
  const slots = new CallSlots(budget.maxConcurrency, deadline);

  async function runChild(target: BoundTask, input: Snapshot, scope: RunBudget, record?: Recorder) {
    const run = (nested?: InvocationTrace) => invoke(target, input.data, scope, nested);
    return record ? record.child(target, input.data, run) : run();
  }

  async function dispatch(alias: string, args: JsonObject) {
    const bound = bindings.get(alias);
    if (!bound || signal.aborted) throw new QuasitError(codes.tool, "Tool not granted: " + alias);
    budget.reserveCall();
    const { target, input } = pinCall(bound, args);
    // A call waiting for a slot holds its input in memory, so the input counts against the budget from the start.
    budget.charge("maxBytes", input.bytes);
    // Take the slot before the child scope exists, so the callee's clock starts when it leaves the queue.
    const free = slots.take();
    const queued = free || !trace ? undefined : queuedCall(target, input.data, trace, track);
    const record = queued ?? trace;
    let release = free;
    let delegated = false;
    try {
      release ??= await slots.wait();
      deadline.check();
      if ("task" in target) {
        let result: JsonObject;
        try {
          const scope = budget.child(target.task.manifest.limits, input.bytes);
          // Trace through disposal. Only delivery to the parent races the deadline.
          const work = runChild(target, input, scope, record).finally(release);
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
      const run = () => executeHost(alias, target, input.data, budget, onUncertainEffect);
      const output = await (record ? record.child(target, input.data, run) : run());
      deadline.check();
      return output;
    } catch (error) {
      queued?.fail(error);
      throw error;
    } finally {
      if (!delegated) release?.();
    }
  }

  function track<T>(call: Promise<T>) {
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
