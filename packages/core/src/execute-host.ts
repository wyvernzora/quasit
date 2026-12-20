import { addAbortListener } from "node:events";

import type { BoundTask, BoundTool } from "./bind-tools.js";
import type { InvokeOptions } from "./engine.js";
import { codes, QuasitError } from "./errors.js";
import type { JsonObject } from "./json.js";
import { notify } from "./notify.js";
import type { RunBudget } from "./run-budget.js";
import { snapshotJson } from "./snapshot-json.js";

export async function executeHost(
  alias: string,
  target: Exclude<BoundTool, BoundTask>,
  input: JsonObject,
  budget: RunBudget,
  onUncertainEffect: InvokeOptions["onUncertainEffect"],
) {
  const { deadline } = budget;
  const { signal } = deadline;
  deadline.check();
  if (!target.input(input)) throw new QuasitError(codes.invalid, "Invalid arguments for " + alias);
  deadline.check();
  let result: JsonObject;
  const listener = addAbortListener(signal, () => {
    notify(onUncertainEffect, { alias, target: target.tool.contract.name });
  });
  try {
    result = await target.tool.execute(input, signal);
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
}
