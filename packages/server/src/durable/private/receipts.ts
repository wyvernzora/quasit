import { codes } from "@quasit/core";

import { claimContract, claimedValue, type LeaseEntry, releaseContract } from "../../engine/tools/lease.js";
import { privateTools } from "../../engine/tools/private/state.js";
import type { FrameBodies, OperationReceipt } from "../frames/kinds.js";
import { isPair, type OpenedStep, unpaired } from "../interruption/scan.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";
import { stepTags } from "../step-name.js";

import { digestOf, type PrivateCall } from "./operations.js";

/** A call that was applied to a run's private state, with what is recorded of that. */
export interface RecordedOperation {
  readonly call: PrivateCall;
  readonly receipt: OperationReceipt;
}

/**
 * Reads the saved steps of a run in their order, and answers at each result what the call did to the private state, or
 * nothing if it did nothing. The tool and its input are those of the open right before. Refuses a receipt that is not of
 * that call, and a call that has none though it cannot have ended so without. Only whoever applies the operations again
 * can tell whether one is of the state that it found.
 */
export function operationReader() {
  let previous: OpenedStep | undefined;
  const turns = turnsOf();
  const read = (saved: OpenedStep): RecordedOperation | undefined => {
    const open = previous;
    previous = saved;
    if (saved.step.tag !== stepTags.leafResult) {
      return undefined;
    }
    if (open?.position !== saved.position - 1 || !isPair(open.step, saved.step)) {
      throw unpaired(saved.position, saved.step);
    }
    const found = operationOf(saved.step.path, open.body as FrameBodies["open"], saved.body as FrameBodies["result"]);
    if (found) {
      turns.add(found.receipt);
    }
    return found;
  };
  return { read, hasGap: turns.hasGap };
}

/**
 * Puts the operations in the order of their turns, and refuses one that is earlier than the one before it. One that
 * comes after another which is not there yet waits for it.
 */
function turnsOf() {
  const waiting = new Map<number, OperationReceipt>();
  let next = 0;
  let latestAt = 0;
  return {
    add(receipt: OperationReceipt) {
      const { order } = receipt;
      if (order < next || waiting.has(order)) {
        throw refusal("a receipt in the turn of another");
      }
      waiting.set(order, receipt);
      for (let turn = waiting.get(next); turn; turn = waiting.get(next)) {
        waiting.delete(next);
        next += 1;
        if (turn.at < latestAt) {
          throw refusal("a receipt that is earlier than the one before it");
        }
        latestAt = turn.at;
      }
    },
    /** Whether an operation had its turn before one of these and is not among them. */
    hasGap: () => waiting.size > 0,
  };
}

function operationOf(path: string, open: FrameBodies["open"], result: FrameBodies["result"]) {
  const { name: tool, mode, input, at } = open;
  const { operation: receipt } = result;
  const isPrivate = mode === "live" && privateTools.has(tool);
  if (!receipt) {
    if (isPrivate && isOfOperation(result)) {
      throw refusal("a private operation without its receipt");
    }
    return undefined;
  }
  if (!isPrivate || input === undefined) {
    throw refusal("a receipt of another call");
  }
  const call = { path, at, tool, input: input as PrivateCall["input"] };
  if (!isOfCall(receipt, call) || !agrees(receipt, result) || !isOfInput(call, receipt)) {
    throw refusal("a receipt that is not of its call");
  }
  return { call, receipt };
}

/** Whether only an operation can have ended so. */
const isOfOperation = (result: FrameBodies["result"]) =>
  result.status === "succeeded" || result.error === codes.lease_lost;

const isOfCall = ({ at, input }: OperationReceipt, call: PrivateCall) =>
  at >= call.at && input === digestOf(call.input);

/**
 * A call can still fail after its operation was applied, for its time or the size of its answer. But it cannot succeed
 * with anything else than that gave, nor say that the tool rejected it or that it lost a lease if that did not.
 */
function agrees({ outcome }: OperationReceipt, result: FrameBodies["result"]) {
  if (result.status === "succeeded") {
    return outcome.status === "succeeded" && outcome.digest === digestOf(result.output);
  }
  const isOwnEnd = result.error === codes.tool || result.error === codes.lease_lost;
  return !isOwnEnd || (outcome.status === "failed" && result.error === toldOf(outcome.error));
}

/** What core says of a call whose tool failed with this. */
const toldOf = (error: string) => (error === codes.lease_lost ? codes.lease_lost : codes.tool);

/** Whether it says what a claim won or a release was for, though that is nothing, and no other operation says either. */
function hasLeases(tool: string, { outcome, acquired, released }: OperationReceipt) {
  const isApplied = outcome.status === "succeeded";
  const isClaim = isApplied && tool === claimContract.name;
  const isRelease = isApplied && tool === releaseContract.name;
  return (acquired !== undefined) === isClaim && (released !== undefined) === isRelease;
}

/** What a claim has of this, or a release. */
interface LeaseInput {
  readonly entries: readonly LeaseEntry[];
  readonly ttlSeconds: number;
  readonly keys: readonly string[];
}

/** Whether its leases are some that the input asks for, and the digest is of the output that they give the call. */
function isOfInput({ tool, input }: PrivateCall, receipt: OperationReceipt) {
  if (!hasLeases(tool, receipt)) {
    return false;
  }
  const { at, outcome, acquired = [], released = [] } = receipt;
  const { entries, ttlSeconds, keys } = input as unknown as LeaseInput;
  const expiry = at + ttlSeconds * 1000;
  const isAsked =
    acquired.every(
      win => win.expiresAt === expiry && entries.findIndex(({ key }) => key === win.key) === win.position,
    ) && released.every(({ key }) => keys.includes(key));
  if (!isAsked || outcome.status === "failed" || privateTools.get(tool)?.readOnly) {
    return isAsked;
  }
  const claimed = acquired.flatMap(({ position }) => entries.slice(position, position + 1)).map(claimedValue);
  // Nothing else that changes something answers anything.
  return outcome.digest === digestOf(tool === claimContract.name ? { claimed } : {});
}

const refusal = (rule: string) => new RecordRefusal(refusalCodes.invalid, rule);
