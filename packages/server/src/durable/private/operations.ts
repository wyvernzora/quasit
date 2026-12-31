import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { codes, type IssuedCall, type Json, type JsonObject, QuasitError, ReplayError, ToolError } from "@quasit/core";

import { type PrivateOutcome, privateToolState } from "../../engine/tools/private/state.js";
import { signedZero } from "../encode-json.js";
import type { OperationReceipt } from "../frames/kinds.js";

/** A call that acts on the private state of its run, at the instant that is recorded for it. */
export interface PrivateCall extends IssuedCall {
  /** The name of the tool's contract. */
  readonly tool: string;
  /** All that the tool gets. */
  readonly input: JsonObject;
}

/** The private state of one evaluation, with what the calls of the run did to it until that is recorded. */
export interface PrivateOperations {
  /** Apply a new call after all that were applied before it. It ends as the tool does. */
  readonly apply: (call: PrivateCall) => Promise<JsonObject>;
  /** Apply a recorded call again. Refuses one that does not do again exactly what its receipt says. */
  readonly restore: (call: PrivateCall, receipt: OperationReceipt) => Promise<void>;
  /** What the call at `path` did, if it was applied and that is not settled yet. */
  readonly receiptOf: (path: string) => OperationReceipt | undefined;
  /** Take note of what is stored of the call at `path`, which has to be what was applied here for it. */
  readonly settle: (path: string, stored: OperationReceipt | undefined) => void;
}

/** Differs for any two outputs that differ, also in the order of their members or the sign of a zero. */
export const digestOf = (output: Json) => createHash("sha256").update(JSON.stringify(output, signedZero)).digest("hex");

type Outcome = OperationReceipt["outcome"];

const codeOf = (error: unknown) => {
  if (error instanceof ToolError) {
    return codes.tool;
  }
  return error instanceof QuasitError ? error.code : codes.internal;
};
const failed = (error: unknown): Outcome => ({ status: "failed", error: codeOf(error) });
const succeeded = ({ output }: PrivateOutcome): Outcome => ({ status: "succeeded", digest: digestOf(output) });

export function privateOperations(): PrivateOperations {
  const state = privateToolState();
  const receipts = new Map<string, OperationReceipt>();
  let applied = 0;

  /** `recorded` has the IDs that a claim gave its wins when it was first applied. */
  async function perform({ tool, input, path, at }: PrivateCall, recorded?: OperationReceipt) {
    const { acquired } = recorded ?? {};
    const place = { at, order: applied++ };
    try {
      const outcome = await state.apply({ tool, input, at, ...(acquired && { acquired }) });
      const { output, ...leases } = outcome;
      receipts.set(path, { ...place, outcome: succeeded(outcome), ...leases });
      return output;
    } catch (error) {
      receipts.set(path, { ...place, outcome: failed(error) });
      throw error;
    }
  }

  return {
    apply: call => perform(call),
    async restore(call, receipt) {
      await perform(call, receipt).catch(() => undefined);
      if (!isDeepStrictEqual(receipts.get(call.path), receipt)) {
        throw otherOperation(call.path);
      }
    },
    receiptOf: path => receipts.get(path),
    settle(path, stored) {
      if (!isDeepStrictEqual(receipts.get(path), stored)) {
        throw otherOperation(path);
      }
      receipts.delete(path);
    },
  };
}

const otherOperation = (path: string) =>
  new ReplayError(`What is recorded of a private operation is not what it does: result of ${path}`);
