import type { BoundTask } from "../bind/tools.js";
import { describeTool } from "../tools/describe.js";
import { codes, QuasitError } from "../errors.js";
import type { JsonObject } from "../json.js";
import type { InvocationTrace } from "../history/record.js";
import { pinCall } from "../bind/pin.js";
import { failureCode } from "../engine/run-error.js";
import type { RunBudget } from "../budget/run.js";
import type { RunContext } from "../engine/run-setup.js";
import type { Snapshot } from "../snapshot-json.js";
import { refuse, testCall } from "../test-run/call.js";

import { queuedCall } from "./queued.js";
import { executeHost } from "./execute-host.js";
import { childScope, refuseOversized } from "./child-scope.js";
import { CallSlots } from "./slots.js";

type Recorder = Pick<InvocationTrace, "child">;

type InvokeChild = (
  child: BoundTask,
  input: JsonObject,
  scope: RunBudget,
  trace?: InvocationTrace,
) => Promise<JsonObject>;

/** Identity and grants come from the closure. No caller-controlled field selects a principal. */
export function dispatcher(
  bindings: BoundTask["bindings"],
  budget: RunBudget,
  { onUncertainEffect, modes }: RunContext,
  invoke: InvokeChild,
  trace?: InvocationTrace,
) {
  const pending = new Set<Promise<unknown>>();
  const { deadline } = budget;
  const slots = new CallSlots(budget.maxConcurrency, deadline);

  async function runChild(target: BoundTask, input: Snapshot, scope: RunBudget, record?: Recorder) {
    const run = (nested?: InvocationTrace) => invoke(target, input.data, scope, nested);
    return record ? record.child(target, input.data, run) : run();
  }

  async function dispatch(alias: string, args: JsonObject) {
    const bound = bindings.get(alias);
    if (!bound || deadline.signal.aborted) throw new QuasitError(codes.tool, "Tool not granted: " + alias);
    budget.reserveCall();
    const { target, input } = testCall(pinCall(bound, args), modes);
    // A call waiting for a slot holds its input in memory, so the input counts against the budget from the start.
    budget.charge("maxBytes", input.bytes);
    refuseOversized(alias, target, input, trace, track);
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
          const scope = childScope(budget, target, input, record, track);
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
      // An answered task is charged in a scope of its own, by its manifest's limits, as a run of it is.
      const host = (scope: RunBudget) => executeHost(alias, target, input.data, scope, onUncertainEffect);
      const answered = (scope = budget.child(target.limits, input.bytes)) => scope.deadline.observe(host(scope));
      const run = () =>
        target.mode === "refused" ? refuse(target, budget) : target.revision === undefined ? host(budget) : answered();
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
    tools: Array.from(bindings, describeTool),
    call: (alias: string, args: JsonObject) => track(dispatch(alias, args)),
    drain: () => Promise.allSettled(pending),
  };
}
