import { codes, inMemoryKeyValueStore, type JsonObject, QuasitError } from "@quasit/core";

import { keyValueTools } from "../key-value.js";
import { leaseTools } from "../lease.js";

import { type LeaseRecord, namedLeaseStore, type Turn } from "./leases.js";

/** One call of a lease or key-value tool. It carries the record of its first execution when it is read back. */
export interface PrivateOperation extends LeaseRecord {
  /** The name of the tool's contract, such as `lease/claim`. */
  readonly tool: string;
  /** The input as the tool received it. */
  readonly input: JsonObject;
  /** The instant recorded for the operation, in epoch milliseconds. */
  readonly at: number;
}

/** What the tool returned, with the record to keep so that the operation can be read back. */
export interface PrivateOutcome extends LeaseRecord {
  readonly output: JsonObject;
}

export interface PrivateToolState {
  /**
   * Apply an operation at its own instant, whether it is executed now or read back. Apply each one once, in recorded
   * order: operations take effect in the order of the calls. It rejects as the tool does.
   */
  apply(operation: PrivateOperation): Promise<PrivateOutcome>;
}

const toolsOver = (turn: () => Turn) => [
  ...leaseTools(namedLeaseStore(turn)),
  ...keyValueTools(inMemoryKeyValueStore(() => turn().at)),
];

/** The names of the tools that can act on such a state. */
export const privateToolNames: ReadonlySet<string> = new Set(
  toolsOver(() => ({ at: 0, record: {} })).map(({ contract }) => contract.name),
);

/**
 * The leases and entries of one test run, empty at first and reachable from nowhere else. It never reads the process's
 * clock, so applying the recorded operations to a new state gives the state they left, however much later that is.
 */
export function privateToolState(): PrivateToolState {
  let turn: Turn = { at: 0, record: {} };
  const tools = toolsOver(() => turn);

  async function perform({ tool, input, at, acquired, released }: PrivateOperation): Promise<PrivateOutcome> {
    turn = { at, record: { ...(acquired && { acquired }), ...(released && { released }) } };
    const named = tools.find(({ contract }) => contract.name === tool);
    if (!named) {
      throw new QuasitError(codes.internal, "A test run has no private state for this tool");
    }
    const output = await named.execute(input, new AbortController().signal);
    return { output, ...turn.record };
  }

  let previous: Promise<unknown> = Promise.resolve();
  return {
    apply(operation) {
      // The stores read the turn, so the next operation waits until this one is done with it.
      const outcome = previous.then(() => perform(operation));
      previous = outcome.catch(() => undefined);
      return outcome;
    },
  };
}
