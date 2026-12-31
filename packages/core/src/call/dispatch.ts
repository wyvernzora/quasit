import type { BoundTask, BoundTool, IssuedCall } from "../bind/tools.js";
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
import { type ChargeBytes, executeHost } from "./execute-host.js";
import { childScope, refuseOversized } from "./child-scope.js";
import { CallSlots } from "./slots.js";

type Recorder = Pick<InvocationTrace, "child">;
type Release = ReturnType<CallSlots["take"]>;

type InvokeChild = (
  child: BoundTask,
  input: JsonObject,
  scope: RunBudget,
  trace?: InvocationTrace,
) => Promise<JsonObject>;

/** The invocation whose calls a dispatcher makes: the tools it was granted, its budget and its trace. */
export interface Caller {
  readonly bindings: BoundTask["bindings"];
  readonly budget: RunBudget;
  readonly trace?: InvocationTrace | undefined;
}

interface Dispatch extends Required<Caller> {
  readonly deadline: RunBudget["deadline"];
  readonly slots: CallSlots;
  readonly modes: RunContext["modes"];
  readonly onUncertainEffect: RunContext["onUncertainEffect"];
  readonly invoke: InvokeChild;
  readonly track: <T>(call: Promise<T>) => Promise<T>;
}

/** Identity and grants come from the closure. No caller-controlled field selects a principal. */
export function dispatcher(caller: Caller, { onUncertainEffect, modes }: RunContext, invoke: InvokeChild) {
  const { bindings, budget, trace } = caller;
  const pending = new Set<Promise<unknown>>();
  const { deadline } = budget;
  const slots = new CallSlots(budget.maxConcurrency, deadline);

  function track<T>(call: Promise<T>) {
    pending.add(call);
    const release = () => {
      pending.delete(call);
    };
    void call.then(release, release);
    return call;
  }

  const calls: Dispatch = { bindings, budget, trace, deadline, slots, modes, onUncertainEffect, invoke, track };
  return {
    tools: Array.from(bindings, describeTool),
    call: (alias: string, args: JsonObject) => track(dispatch(calls, alias, args)),
    drain: () => Promise.allSettled(pending),
  };
}

async function runChild(
  invoke: InvokeChild,
  { target, input }: { target: BoundTask; input: Snapshot },
  scope: RunBudget,
  record?: Recorder,
) {
  const run = (nested?: InvocationTrace) => invoke(target, input.data, scope, nested);
  return record ? record.child(target, input.data, run) : run();
}

async function dispatch(calls: Dispatch, alias: string, args: JsonObject) {
  const { budget, deadline, slots, track, invoke } = calls;
  const { target, input } = admitCall(calls, alias, args);
  // Take the slot before the child scope exists, so the callee's clock starts when it leaves the queue.
  const free = slots.take();
  const { queued, record } = queueIfWaiting(calls, free, target, input);
  let release = free;
  let delegated = false;
  try {
    release ??= await slots.wait();
    deadline.check();
    if ("task" in target) {
      let result: JsonObject;
      try {
        const scope = childScope(budget, target, input, { record, track });
        // Trace through disposal. Only delivery to the parent races the deadline.
        const work = runChild(invoke, { target, input }, scope, record).finally(release);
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
    const run = hostRun(calls, alias, target, input);
    const output = await (record ? record.child(target, input.data, run) : run());
    deadline.check();
    return output;
  } catch (error) {
    queued?.fail(error);
    throw error;
  } finally {
    if (!delegated) {
      release?.();
    }
  }
}

/** A call without a free slot waits, and its own record is kept until it runs or fails. */
function queueIfWaiting({ trace, track }: Dispatch, free: Release | undefined, target: BoundTool, input: Snapshot) {
  const queued = free || !trace ? undefined : queuedCall(target, input.data, trace, track);
  return { queued, record: queued ?? trace };
}

/** Grant, reserve and charge a call, and apply a test run's rule and its callee's size limit to its input. */
function admitCall({ bindings, budget, deadline, modes, trace, track }: Dispatch, alias: string, args: JsonObject) {
  const bound = bindings.get(alias);
  if (!bound || deadline.signal.aborted) {
    throw new QuasitError(codes.tool, "Tool not granted: " + alias);
  }
  budget.reserveCall();
  const { target, input } = testCall(pinCall(bound, args), modes);
  // A call waiting for a slot holds its input in memory, so the input counts against the budget from the start.
  budget.charge("maxBytes", input.bytes);
  refuseOversized(alias, target, input, { record: trace, track });
  return { target, input };
}

const chargeBytes: ChargeBytes = (account, bytes) => {
  account.charge("maxBytes", bytes);
};

interface HostRun extends Pick<Dispatch, "budget" | "onUncertainEffect"> {
  /** How the answer is charged, once it is measured. */
  readonly charge?: ChargeBytes;
  readonly issued?: IssuedCall;
}

/** The work of an admitted call to a host tool, or of one that a test run answers or refuses. */
export function hostRun(
  { budget, onUncertainEffect, charge = chargeBytes, issued }: HostRun,
  alias: string,
  target: Exclude<BoundTool, BoundTask>,
  input: Snapshot,
) {
  // An answered task is charged in a scope of its own, by its manifest's limits, as a run of it is.
  const host = (scope: RunBudget) =>
    executeHost({ alias, target, input: input.data, issued }, scope, onUncertainEffect, charge);
  const answered = (scope = budget.child(target.limits, input.bytes)) => scope.deadline.observe(host(scope));
  const refused = () =>
    refuse(target, bytes => {
      charge(budget, bytes);
    });
  return () => (target.mode === "refused" ? refused() : target.revision === undefined ? host(budget) : answered());
}
