import { type EdgeDecorator, type HostTool, type JsonObject, namespace } from "@quasit/core";

import { type LocalTools, localTools } from "../../engine/tools/local.js";
import { UnknownCommitError } from "../../store/lock/decision.js";
import { type DescribedTool, storedTool } from "../admission/terms.js";
import { unlessRequested } from "../cancellation/undecided.js";
import { type LocalChanges, PermissionLostError } from "../changes/make.js";
import { OwnerLostError } from "../changes/owner.js";
import type { SourcePin } from "../frames/kinds.js";

import { listTools } from "./ask.js";
import { type Call, execute, type Guards, refuseEnded, refuseOther, refuseRevoked, stayOwner } from "./guards.js";
import { type Reach, reaching } from "./reach.js";
import type { HeldCall } from "./sending/handoff.js";
import type { Sending } from "./sending/hold.js";
import { type Carrying, sendOnce } from "./sending/once.js";
import { endsRun } from "./sending/recheck.js";
import { type Authorize, within } from "./sending/scope.js";
import { unavailable } from "./sources.js";

export interface Dispatching extends Guards {
  /** The host's own tools as they are now, but those that change what it stores. */
  readonly tools: readonly HostTool[];
  /** Those that change what the host stores. Without them no call does. */
  readonly changes?: LocalChanges | undefined;
  readonly reach: Reach;
  /** Aborts when the runs close. */
  readonly closing: AbortSignal;
  /** Gets each call to a source, which settles once it holds no connection any more, however late. */
  readonly late: Set<Promise<unknown>>;
  /** Gets the path of each call as its request is handed over to be sent. */
  readonly handedOff: Set<string>;
  /** Those of the tools that a run may know. Anything but the server's is for tests. */
  readonly registered?: LocalTools;
}

/**
 * Runs each new call by what the server has now, if that is still what was recorded and the policy still grants it to
 * this one binding. Core asks for no call that has a saved result. A run whose terms are not for the server's own state
 * gets nothing here, whatever else it was given.
 *
 * A call that may not begin since somebody asked for the run to be cancelled does not fail. It waits, and holds no
 * connection meanwhile, until the evaluation is stopped or nobody waits for the call any more.
 */
export function liveCalls(dispatching: Dispatching): EdgeDecorator {
  const { terms } = dispatching;
  const own = new Set(terms.hosts.map(({ contract }) => contract.name));
  return (caller, binding, tool) => {
    const reach = own.has(binding.target) ? callOwn : callSource;
    const run = terms.state === "server" ? reach : refuseCall;
    const edge = { caller, binding, recorded: storedTool(tool) };
    return {
      ...tool,
      execute: (input, signal, refuseStopped, issued) => {
        const call = { ...edge, input, signal, refuseStopped, path: issued?.path };
        return unlessRequested(dispatching.fence, signal, () => run(dispatching, call));
      },
    };
  };
}

const refuseCall = () => Promise.reject(unavailable());

async function callOwn(dispatching: Dispatching, call: Call) {
  const { target } = call.binding;
  const { registered = localTools } = dispatching;
  const effect = registered.get(target);
  if (!effect) {
    throw unavailable();
  }
  await stayOwner(dispatching, call);
  refuseRevoked(dispatching, call);
  const named = ({ contract }: DescribedTool) => contract.name === target;
  return effect === "change"
    ? change(dispatching, call, dispatching.changes?.tools.find(named))
    : execute(dispatching, call, dispatching.tools.find(named));
}

/** Make a change that the call may still make as it is committed, whatever it has waited for. */
async function change(dispatching: Dispatching, call: Call, tool: LocalChanges["tools"][number] | undefined) {
  const { recorded, input, signal, caller, binding } = call;
  if (!tool) {
    throw unavailable();
  }
  refuseOther(tool, recorded);
  refuseEnded(dispatching, call);
  const refuse = () => {
    refuseRevoked(dispatching, call);
    refuseEnded(dispatching, call);
  };
  try {
    return await tool.change({ caller, binding, input, signal, refuse });
  } catch (error) {
    if (error instanceof PermissionLostError) {
      throw unavailable();
    }
    return stopIfLost(dispatching, call, error);
  }
}

/** Throws the error, and stops a run that may have another owner, could not be checked or may have made its change. */
async function stopIfLost(dispatching: Dispatching, call: Call, error: unknown): Promise<never> {
  if (error instanceof OwnerLostError) {
    // The library says which of its errors this is.
    await stayOwner(dispatching, call).catch((reason: unknown) => {
      // A check that ended with the call says nothing of the run.
      if (call.signal.aborted) {
        dispatching.stop(error);
      }
      throw reason;
    });
  }
  if (endsRun(error) || error instanceof UnknownCommitError) {
    dispatching.stop(error);
  }
  throw error;
}

async function callSource(dispatching: Dispatching, call: Call) {
  const name = namespace(call.binding.target);
  const pin = dispatching.terms.sources.find(source => source.name === name);
  if (!pin) {
    throw unavailable();
  }
  await stayOwner(dispatching, call);
  refuseRevoked(dispatching, call);
  refuseEnded(dispatching, call);
  const { result, released } = sendOnce(sendingOf(dispatching, call, pin), held =>
    carryOut(dispatching, call, held, pin.name),
  );
  dispatching.late.add(released);
  void released.then(() => dispatching.late.delete(released));
  return result;
}

function sendingOf({ reach, policy, closing, clock, fence }: Dispatching, call: Call, pin: SourcePin): Sending {
  const { caller, binding, recorded, signal, refuseStopped } = call;
  const stops = { signal, closing, clock, refuseStopped, fence };
  return { ...reaching(reach, pin), edge: { caller, binding }, recorded, stops, policy };
}

function noteHandOff({ handedOff }: Dispatching, { path }: Call) {
  if (path !== undefined) {
    handedOff.add(path);
  }
}

/** Stops the run as soon as a check of its request fails, since a driver can make another error of that or wait on. */
function stoppingRun(dispatching: Dispatching, call: Call, authorize: Authorize): Authorize {
  return async signal => {
    const start = await authorize(signal).catch((error: unknown) => stopIfLost(dispatching, call, error));
    return () => {
      try {
        start();
      } catch (error) {
        if (endsRun(error)) {
          dispatching.stop(error);
        }
        throw error;
      }
    };
  };
}

/** List and call over the connection of this name. */
function carryOut(dispatching: Dispatching, call: Call, held: HeldCall, connection: string): Carrying<JsonObject> {
  const scope = { connection, setUp: stoppingRun(dispatching, call, held.setUp) };
  const listAndCall = async () => {
    const tools = await within(scope, () => listTools(held.source, call.signal)).catch(() => {
      throw unavailable();
    });
    // Again, since the run and the policy can have changed while the source answered.
    await stayOwner(dispatching, call);
    refuseRevoked(dispatching, call);
    const tool = tools.get(call.binding.target);
    const send: Authorize = async signal => {
      await held.recheck(tool, signal);
      return () => {
        held.start(() => {
          noteHandOff(dispatching, call);
        });
      };
    };
    return within({ ...scope, call: stoppingRun(dispatching, call, send) }, async () =>
      execute(dispatching, call, tool),
    );
  };
  const result = listAndCall();
  return { result, settled: result };
}
