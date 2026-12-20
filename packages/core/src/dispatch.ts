import { addAbortListener } from "node:events";

import type { BoundCell, BoundTool } from "./bind-tools.js";
import type { Contract } from "./cell.js";
import type { InvokeOptions } from "./engine.js";
import { codes, QuasitError } from "./errors.js";
import type { JsonObject } from "./json.js";
import { notify } from "./notify.js";
import type { RunBudget } from "./run-budget.js";
import { snapshotJson, type Snapshot } from "./snapshot-json.js";

type InvokeChild = (child: BoundCell, input: Snapshot, scope: RunBudget) => Promise<JsonObject>;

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
) {
  const pending = new Set<Promise<JsonObject>>();
  const { deadline } = budget;
  const { signal } = deadline;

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
          const work = invoke(target, input, scope).finally(release);
          delegated = true;
          void track(work);
          result = await scope.deadline.observe(work);
        } catch (error) {
          deadline.check();
          const code = error instanceof QuasitError ? error.code : codes.internal;
          throw new QuasitError(code, "Cell failed: " + alias);
        }
        deadline.check();
        return result;
      }
      budget.charge("maxBytes", input.bytes);
      if (!target.input(input.data)) throw new QuasitError(codes.invalid, "Invalid arguments for " + alias);
      deadline.check();
      let result: JsonObject;
      const listener = addAbortListener(signal, () => {
        notify(onUncertainEffect, { alias, target: target.tool.contract.name });
      });
      try {
        result = await target.tool.execute(input.data, signal);
        // A synchronous operation may have delayed the timer past the deadline.
        deadline.check();
      } catch {
        deadline.check();
        throw new QuasitError(codes.tool, "Tool failed: " + alias);
      } finally {
        listener[Symbol.dispose]();
      }
      const output = snapshotJson(result);
      budget.charge("maxBytes", output.bytes);
      if (!target.output(output.data)) throw new QuasitError(codes.invalid, "Invalid result from " + alias);
      deadline.check();
      return output.data;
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
