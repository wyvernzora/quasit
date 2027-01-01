import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { codes, type IssuedCall, type Json, type JsonObject, QuasitError, ReplayError, ToolError } from "@quasit/core";

import type { Acquisition, LeaseRecord } from "../../engine/tools/private/leases.js";
import { type PrivateOutcome, privateTools, privateToolState } from "../../engine/tools/private/state.js";
import { signedZero } from "../encode-json.js";
import type { OperationReceipt } from "../frames/kinds.js";

/** A call that acts on the private state of its run. It has its turn no earlier than `at`. */
export interface PrivateCall extends IssuedCall {
  /** The name of the tool's contract. */
  readonly tool: string;
  /** All that the tool gets. */
  readonly input: JsonObject;
}

/** The private state of one evaluation, with what the calls of the run did to it until that is recorded. */
export interface PrivateOperations {
  /**
   * Apply a new call after all that were applied before it. It ends as the tool does. `refuse` throws if the call may
   * not begin any more. It is asked last, once the call has its turn, and a call that it refuses leaves nothing.
   */
  readonly apply: (call: PrivateCall, refuse?: () => void) => Promise<JsonObject>;
  /** Throws once a lease has expired that the run won and did not give back, for what acts outside of this state. */
  readonly refuseLost: () => void;
  /** Apply a recorded call again. Refuses one that does not do again exactly what its receipt says. */
  readonly restore: (call: PrivateCall, receipt: OperationReceipt) => Promise<void>;
  /** What the call at `path` did, if it was applied and that is not settled yet. */
  readonly receiptOf: (path: string) => OperationReceipt | undefined;
  /** Take note of what is stored of the call at `path`, which has to be what was applied here for it. */
  readonly settle: (path: string, stored: OperationReceipt | undefined) => void;
}

/** Differs for any two values that differ, also in the order of their members or the sign of a zero. */
export const digestOf = (value: Json) => createHash("sha256").update(JSON.stringify(value, signedZero)).digest("hex");

type Outcome = OperationReceipt["outcome"];

const codeOf = (error: unknown) => {
  if (error instanceof ToolError) {
    return codes.tool;
  }
  return error instanceof QuasitError ? error.code : codes.internal;
};
const failed = (error: unknown): Outcome => ({ status: "failed", error: codeOf(error) });
/** Refuse whatever would change something once a lease has expired that the run won and did not give back. */
function refuseLost(held: readonly Acquisition[], at: number, tool = "") {
  if (!privateTools.get(tool)?.readOnly && held.some(({ expiresAt }) => expiresAt <= at)) {
    throw new QuasitError(codes.lease_lost, "Leases were lost");
  }
}

const heldAfter = (held: readonly Acquisition[], { acquired = [], released = [] }: LeaseRecord) => [
  ...held.filter(({ id }) => !released.some(lease => lease.id === id)),
  ...acquired,
];

const succeeded = ({ output }: PrivateOutcome): Outcome => ({ status: "succeeded", digest: digestOf(output) });

/** The state takes one call at a time, and what one did decides on the next. */
function oneAtATime() {
  let previous: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>, refuse?: () => void) => {
    const done = previous.then(() => {
      refuse?.();
      return work();
    });
    previous = done.catch(() => undefined);
    return done;
  };
}

/** `now` is the clock of the evaluation. A new call is applied at what that says once the call has its turn. */
export function privateOperations(now: () => number): PrivateOperations {
  const state = privateToolState();
  const receipts = new Map<string, OperationReceipt>();
  /** What the run won and did not release, lost leases too. */
  let held: readonly Acquisition[] = [];
  let applied = 0;
  /** When the latest call had its turn. Expired state is gone, so time never goes back behind it. */
  let turnAt = 0;
  const inTurn = oneAtATime();

  /** `recorded` has the time at which a call was first applied, and the IDs that a claim gave its wins then. */
  async function perform({ tool, input, path, at }: PrivateCall, recorded?: OperationReceipt) {
    const { acquired } = recorded ?? {};
    turnAt = recorded?.at ?? Math.max(turnAt, at, now());
    const place = { at: turnAt, order: applied++, input: digestOf(input) };
    try {
      refuseLost(held, turnAt, tool);
      const outcome = await state.apply({ tool, input, at: turnAt, ...(acquired && { acquired }) });
      const { output, ...leases } = outcome;
      held = heldAfter(held, leases);
      receipts.set(path, { ...place, outcome: succeeded(outcome), ...leases });
      return output;
    } catch (error) {
      receipts.set(path, { ...place, outcome: failed(error) });
      throw error;
    }
  }

  return {
    apply: (call, refuse) => inTurn(() => perform(call), refuse),
    refuseLost: () => {
      refuseLost(held, Math.max(turnAt, now()));
    },
    async restore(call, receipt) {
      await inTurn(() => perform(call, receipt)).catch(() => undefined);
      requireSame(call.path, receipts.get(call.path), receipt);
    },
    receiptOf: path => receipts.get(path),
    settle(path, stored) {
      requireSame(path, receipts.get(path), stored);
      receipts.delete(path);
    },
  };
}

function requireSame(path: string, found: OperationReceipt | undefined, recorded: OperationReceipt | undefined) {
  if (!isDeepStrictEqual(found, recorded)) {
    throw new ReplayError(`What is recorded of a private operation is not what it does: result of ${path}`);
  }
}
