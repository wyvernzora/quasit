import { claimContract, releaseContract } from "../../engine/tools/lease.js";
import { privateToolNames } from "../../engine/tools/private/state.js";
import type { FrameBodies, OperationReceipt } from "../frames/kinds.js";
import { isPair, unpaired } from "../interruption/scan.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";
import { type NamedStep, stepTags } from "../step-name.js";

import { digestOf, type PrivateCall } from "./operations.js";

/** A saved step of a run that was opened for its own place. */
export interface OpenedStep {
  readonly position: number;
  readonly step: NamedStep;
  readonly body: FrameBodies["open" | "enter" | "result" | "close"];
}

/** A call that was applied to a run's private state, with what is recorded of that. */
export interface RecordedOperation {
  readonly call: PrivateCall;
  readonly receipt: OperationReceipt;
}

/**
 * Reads the saved steps of a run in their order, and answers at each result what the call did to the private state, or
 * nothing if it did nothing. The tool, its input and its instant are those of the open right before. Refuses a receipt
 * that is not of that call, and a call that has none though it cannot have ended so without.
 */
export function operationReader() {
  let previous: OpenedStep | undefined;
  return (saved: OpenedStep): RecordedOperation | undefined => {
    const open = previous;
    previous = saved;
    if (saved.step.tag !== stepTags.leafResult) {
      return undefined;
    }
    if (open?.position !== saved.position - 1 || !isPair(open.step, saved.step)) {
      throw unpaired(saved.position, saved.step);
    }
    return operationOf(saved.step.path, open.body as FrameBodies["open"], saved.body as FrameBodies["result"]);
  };
}

function operationOf(path: string, open: FrameBodies["open"], result: FrameBodies["result"]) {
  const { name: tool, mode, input, at } = open;
  const { operation: receipt } = result;
  const isPrivate = mode === "live" && privateToolNames.has(tool);
  if (!receipt) {
    if (isPrivate && result.status === "succeeded") {
      throw refusal("a private operation without its receipt");
    }
    return undefined;
  }
  if (!isPrivate || input === undefined || receipt.at !== at) {
    throw refusal("a receipt of another call");
  }
  if (!agrees(receipt, result) || !hasLeases(tool, receipt)) {
    throw refusal("a receipt that is not of its result");
  }
  return { call: { path, at, tool, input: input as PrivateCall["input"] }, receipt };
}

/** A call can still fail after its operation was applied, but it cannot succeed with anything else than that gave. */
const agrees = ({ outcome }: OperationReceipt, result: FrameBodies["result"]) =>
  result.status !== "succeeded" || (outcome.status === "succeeded" && outcome.digest === digestOf(result.output));

/** Whether it says what a claim won or a release was for, though that is nothing, and no other operation says either. */
function hasLeases(tool: string, { outcome, acquired, released }: OperationReceipt) {
  const isApplied = outcome.status === "succeeded";
  const isClaim = isApplied && tool === claimContract.name;
  const isRelease = isApplied && tool === releaseContract.name;
  return (acquired !== undefined) === isClaim && (released !== undefined) === isRelease;
}

const refusal = (rule: string) => new RecordRefusal(refusalCodes.invalid, rule);
