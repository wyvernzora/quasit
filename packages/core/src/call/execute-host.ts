import { addAbortListener } from "node:events";

import type { BoundTask, BoundTool, IssuedCall } from "../bind/tools.js";
import type { InvokeOptions } from "../engine/interface.js";
import { failureCode } from "../engine/run-error.js";
import { codes, QuasitError } from "../errors.js";
import type { JsonObject } from "../json.js";
import { notify } from "../notify.js";
import type { RunBudget } from "../budget/run.js";
import { type Snapshot, snapshotJson } from "../snapshot-json.js";
import { ToolError, toolErrorText } from "../tools/error.js";

export interface HostCall {
  readonly alias: string;
  readonly target: Exclude<BoundTool, BoundTask>;
  readonly input: JsonObject;
  readonly issued?: IssuedCall | undefined;
  /** Called right before the tool is, once its input was accepted. */
  readonly onBegin?: () => void;
}

/** Charges the bytes of an answer to an account. */
export type ChargeBytes = (account: RunBudget, bytes: number) => void;

/** What a tool came to, as it was when the tool ended. Nothing of it was charged or checked against the contract yet. */
export type HostAnswer = { readonly output: Snapshot } | { readonly failure: QuasitError; readonly text?: string };

export function executeHost(
  call: HostCall,
  budget: RunBudget,
  onUncertainEffect: InvokeOptions["onUncertainEffect"],
  charge: ChargeBytes,
) {
  return runTool(call, budget, onUncertainEffect, answer => acceptAnswer(call, answer, budget, charge));
}

/** Run the tool if it accepts the input. Rejects if it was not run, or if it ended only once its caller had. */
export function askHost(call: HostCall, budget: RunBudget, onUncertainEffect: InvokeOptions["onUncertainEffect"]) {
  return runTool(call, budget, onUncertainEffect, answer => answer);
}

/** `take` has the answer in the same step in which the tool gave it, before the caller can make another call. */
async function runTool<T>(
  { alias, target, input, issued, onBegin }: HostCall,
  { deadline }: RunBudget,
  onUncertainEffect: InvokeOptions["onUncertainEffect"],
  take: (answer: HostAnswer) => T,
) {
  const { signal } = deadline;
  deadline.check();
  if (!target.input(input)) {
    throw new QuasitError(codes.invalid, "Invalid arguments for " + alias);
  }
  deadline.check();
  let ended: { readonly result: JsonObject } | { readonly error: unknown };
  const listener = addAbortListener(signal, () => {
    notify(onUncertainEffect, { alias, target: target.tool.contract.name });
  });
  try {
    onBegin?.();
    ended = { result: await target.tool.execute(input, signal, deadline.check.bind(deadline), issued) };
    // A synchronous operation may have delayed the timer past the deadline.
    deadline.check();
  } catch (error) {
    deadline.check();
    ended = { error };
  } finally {
    listener[Symbol.dispose]();
  }
  return take("error" in ended ? toolFailure(alias, ended.error) : { output: snapshotJson(ended.result) });
}

/** What the caller gets of an error that the tool threw. */
function toolFailure(alias: string, error: unknown): HostAnswer {
  if (failureCode(error) === codes.lease_lost) {
    // Without its message, which could name the keys.
    return { failure: new QuasitError(codes.lease_lost, "Lease lost: " + alias) };
  }
  // Only a reported error's text, recapped, reaches the caller.
  const text = toolErrorText(error);
  if (text === undefined) {
    return { failure: new QuasitError(codes.tool, "Tool failed: " + alias) };
  }
  return { failure: new QuasitError(codes.tool, "Tool failed: " + alias, { cause: new ToolError(text) }), text };
}

/**
 * Charge and check what the tool came to, so exhausting the budget here leaves no effect uncertain. A text that the tool
 * reported costs bytes like an output.
 */
export function acceptAnswer(
  { alias, target }: Pick<HostCall, "alias" | "target">,
  answer: HostAnswer,
  budget: RunBudget,
  charge: ChargeBytes,
) {
  if ("failure" in answer) {
    if (answer.text !== undefined) {
      charge(budget, Buffer.byteLength(answer.text));
    }
    throw answer.failure;
  }
  const { output } = answer;
  charge(budget, output.bytes);
  if (!target.output(output.data)) {
    throw new QuasitError(codes.invalid, "Invalid result from " + alias);
  }
  budget.deadline.check();
  return output.data;
}
