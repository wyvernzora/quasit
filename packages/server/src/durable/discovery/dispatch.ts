import { type EdgeDecorator, type HostTool, type JsonObject, namespace, ToolError } from "@quasit/core";

import { type LocalTools, localTools } from "../../engine/tools/local.js";
import { privateTools } from "../../engine/tools/private/state.js";
import { type DescribedTool, storedTool } from "../admission/terms.js";
import { unlessRequested } from "../cancellation/undecided.js";
import { type LocalChanges, PermissionLostError } from "../changes/make.js";
import type { SourcePin } from "../frames/kinds.js";
import type { Stoppable } from "../host/attempt.js";

import { listTools } from "./ask.js";
import {
  type Call,
  execute,
  type Guards,
  refuseEnded,
  refuseOther,
  refuseRevoked,
  stayOwner,
  stopIfLost,
} from "./guards.js";
import { type Reach, reaching } from "./reach.js";
import type { HeldCall } from "./sending/handoff.js";
import type { Sending } from "./sending/hold.js";
import { sendOnce } from "./sending/once.js";
import { type Authorize, type Carrying, within } from "./sending/scope.js";
import { unavailable } from "./sources.js";

/** What the calls to the sources of a run are carried out with. */
interface SourceCalling extends Guards, Pick<Stoppable, "late" | "handedOff"> {
  readonly reach: Reach;
  /** Throws once the run has lost a lease that is not one of its `reach`, and so none that the database knows of. */
  readonly refuseLost?: () => void;
}

export interface Dispatching extends SourceCalling {
  /** The host's own tools as they are now, but those that change what it stores. */
  readonly tools: readonly HostTool[];
  /** Those that change what the host stores. Without them no call does. */
  readonly changes?: LocalChanges | undefined;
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
  if (effect === "wait") {
    const tool = privateTools.get(target);
    const refuse = () => Promise.reject(new ToolError("Only a run can wait, and this is none."));
    return execute(dispatching, call, tool && { ...tool, execute: refuse });
  }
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

/** Calls the tool of a source over its connection, if the run has a source of that name. */
export async function callSource(dispatching: SourceCalling, call: Call) {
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
  // Before the task hears of it, which could catch the error and go on.
  return result.catch((error: unknown) => stopIfLost(dispatching, call, error));
}

function sendingOf(dispatching: SourceCalling, call: Call, pin: SourcePin): Sending {
  const { reach, policy, clock, fence, refuseLost } = dispatching;
  const { caller, binding, recorded, signal } = call;
  // Not in the call itself, where it would also be the reason of an answer that was lost.
  const refuseStopped = () => {
    call.refuseStopped();
    refuseLost?.();
  };
  const stops = { signal, clock, refuseStopped, fence };
  return { ...reaching(reach, pin), edge: { caller, binding }, recorded, stops, policy };
}

function noteHandOff({ handedOff }: SourceCalling, { path }: Call) {
  if (path !== undefined) {
    handedOff.add(path);
  }
}

/** List and call over the connection of this name. */
function carryOut(dispatching: SourceCalling, call: Call, held: HeldCall, connection: string): Carrying<JsonObject> {
  let tool: HostTool | undefined;
  const send: Authorize = async signal => {
    await held.recheck(tool, signal);
    return () => {
      held.start(() => {
        noteHandOff(dispatching, call);
      });
    };
  };
  const { signal, refuseStopped } = call;
  return within({ connection, signal, setUp: held.setUp, call: send, refuseStopped }, async signal => {
    const tools = await listTools(held.source, signal).catch(() => {
      throw unavailable();
    });
    // Again, since the run and the policy can have changed while the source answered.
    await stayOwner(dispatching, call);
    refuseRevoked(dispatching, call);
    tool = tools.get(call.binding.target);
    return execute(dispatching, { ...call, signal }, tool);
  });
}
