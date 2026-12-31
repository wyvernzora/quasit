import { addAbortListener } from "node:events";

import type { BoundTask, BoundTool, IssuedCall } from "../bind/tools.js";
import type { InvokeOptions } from "../engine/interface.js";
import { failureCode } from "../engine/run-error.js";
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
  readonly issued?: IssuedCall | undefined;
}

/** Charges the bytes of an answer to an account. */
export type ChargeBytes = (account: RunBudget, bytes: number) => void;

export async function executeHost(
  { alias, target, input, issued }: HostCall,
  budget: RunBudget,
  onUncertainEffect: InvokeOptions["onUncertainEffect"],
  charge: ChargeBytes,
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
    answer = { result: await target.tool.execute(input, signal, deadline.check.bind(deadline), issued) };
    // A synchronous operation may have delayed the timer past the deadline.
    deadline.check();
  } catch (error) {
    deadline.check();
    if (failureCode(error) === codes.lease_lost) {
      // Without its message, which could name the keys.
      throw new QuasitError(codes.lease_lost, "Lease lost: " + alias);
    }
    // Only a reported error's text, recapped, reaches the caller.
    const text = toolErrorText(error);
    if (text === undefined) {
      throw new QuasitError(codes.tool, "Tool failed: " + alias);
    }
    answer = { text };
  } finally {
    listener[Symbol.dispose]();
  }
  return acceptAnswer({ alias, target }, answer, budget, charge);
}

type ToolAnswer = { result: JsonObject } | { text: string };

// The tool has answered, so exhausting the budget below leaves no effect uncertain. A text costs bytes like an output.
function acceptAnswer(
  { alias, target }: Pick<HostCall, "alias" | "target">,
  answer: ToolAnswer,
  budget: RunBudget,
  charge: ChargeBytes,
) {
  if ("text" in answer) {
    charge(budget, Buffer.byteLength(answer.text));
    throw new QuasitError(codes.tool, "Tool failed: " + alias, { cause: new ToolError(answer.text) });
  }
  const output = snapshotJson(answer.result);
  charge(budget, output.bytes);
  if (!target.output(output.data)) {
    throw new QuasitError(codes.invalid, "Invalid result from " + alias);
  }
  budget.deadline.check();
  return output.data;
}
