import { addAbortListener } from "node:events";

import type { BoundTask, BoundTool } from "../bind/tools.js";
import type { InvokeOptions } from "../engine/interface.js";
import { codes, QuasitError } from "../errors.js";
import type { JsonObject } from "../json.js";
import { notify } from "../notify.js";
import type { RunBudget } from "../budget/run.js";
import { snapshotJson } from "../snapshot-json.js";
import { ToolError, toolErrorText } from "../tools/error.js";

export interface HostCall {
  readonly alias: string;
  readonly target: Exclude<BoundTool, BoundTask>;
  readonly input: JsonObject;
}

export async function executeHost(
  { alias, target, input }: HostCall,
  budget: RunBudget,
  onUncertainEffect: InvokeOptions["onUncertainEffect"],
) {
  const { deadline } = budget;
  const { signal } = deadline;
  deadline.check();
  if (!target.input(input)) {
    throw new QuasitError(codes.invalid, "Invalid arguments for " + alias);
  }
  deadline.check();
  let answer: ToolAnswer;
  const listener = addAbortListener(signal, () => {
    notify(onUncertainEffect, { alias, target: target.tool.contract.name });
  });
  try {
    answer = { result: await target.tool.execute(input, signal) };
    // A synchronous operation may have delayed the timer past the deadline.
    deadline.check();
  } catch (error) {
    deadline.check();
    // Only a reported error's text, recapped, reaches the caller.
    const text = toolErrorText(error);
    if (text === undefined) {
      throw new QuasitError(codes.tool, "Tool failed: " + alias);
    }
    answer = { text };
  } finally {
    listener[Symbol.dispose]();
  }
  return acceptAnswer({ alias, target }, answer, budget, deadline);
}

type ToolAnswer = { result: JsonObject } | { text: string };

// The tool has answered, so exhausting the budget below leaves no effect uncertain. A text costs bytes like an output.
function acceptAnswer(
  { alias, target }: Pick<HostCall, "alias" | "target">,
  answer: ToolAnswer,
  budget: RunBudget,
  deadline: RunBudget["deadline"],
) {
  if ("text" in answer) {
    budget.charge("maxBytes", Buffer.byteLength(answer.text));
    throw new QuasitError(codes.tool, "Tool failed: " + alias, { cause: new ToolError(answer.text) });
  }
  const output = snapshotJson(answer.result);
  budget.charge("maxBytes", output.bytes);
  if (!target.output(output.data)) {
    throw new QuasitError(codes.invalid, "Invalid result from " + alias);
  }
  deadline.check();
  return output.data;
}
