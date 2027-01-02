import { codes, type HostTool, inMemoryKeyValueStore, type JsonObject, QuasitError } from "@quasit/core";

import { keyValueTools } from "../key-value.js";
import { leaseTools } from "../lease.js";
import { testedWaits } from "../wait.js";

import { type LeaseRecord, namedLeaseStore, type Turn } from "./leases.js";

/** One call of a tool of the server's own. */
export interface PrivateOperation {
  /** The name of the tool's contract, such as `lease/claim`. */
  readonly tool: string;
  /** The input as the tool received it. */
  readonly input: JsonObject;
  /** The instant of the operation, in epoch milliseconds. */
  readonly at: number;
}

/** What the tool returned, with what it did to the leases. */
export interface PrivateOutcome extends LeaseRecord {
  readonly output: JsonObject;
}

export interface PrivateToolState {
  /** Apply an operation at its own instant, once the one before it has ended. It rejects as the tool does. */
  apply(operation: PrivateOperation): Promise<PrivateOutcome>;
}

function toolsOver(turn: () => Turn) {
  const leases = namedLeaseStore(turn);
  const now = () => turn().at;
  return [...leaseTools(leases), ...keyValueTools(inMemoryKeyValueStore(now)), ...testedWaits(now, leases.holdsAny)];
}

/** What the tools are that can act on such a state, by their names. */
export const privateTools: ReadonlyMap<string, Omit<HostTool, "execute">> = new Map(
  toolsOver(() => ({ at: 0, record: {} })).map(tool => [tool.contract.name, tool]),
);

/**
 * The leases and entries of one test run, empty at first and reachable from nowhere else. It never reads the process's
 * clock.
 */
export function privateToolState(): PrivateToolState {
  let turn: Turn = { at: 0, record: {} };
  const tools = toolsOver(() => turn);

  async function apply({ tool, input, at }: PrivateOperation): Promise<PrivateOutcome> {
    turn = { at, record: {} };
    const named = tools.find(({ contract }) => contract.name === tool);
    if (!named) {
      throw new QuasitError(codes.internal, "A test run has no private state for this tool");
    }
    const output = await named.execute(input, new AbortController().signal);
    return { output, ...turn.record };
  }

  return { apply };
}
