import { type EdgeDecorator, type HostTool, type IssuedCall, type JsonObject, namespace } from "@quasit/core";

import { localTools } from "../../engine/tools/local.js";
import { privateTools } from "../../engine/tools/private/state.js";
import { type DescribedTool, storedTool } from "../admission/terms.js";
import { unlessRequested } from "../cancellation/undecided.js";
import type { PrivateOperations } from "../private/operations.js";

import { type Call, execute, type Guards, refuseEnded, refuseOther, refuseRevoked, stayOwner } from "./guards.js";
import { unavailable } from "./sources.js";

/**
 * A tool of a source that was made so that it cannot do anything but read, whatever it is asked. Nothing that a tool
 * says of itself makes it one, nor does its method or its place in a plan.
 */
export interface RestrictedReader extends DescribedTool {
  readonly read: HostTool["execute"];
}

export interface Isolating extends Guards {
  /** The exact targets that the plan lets the run call. */
  readonly live: readonly string[];
  /** Applies a call of the host's own tools to the state of this run alone. */
  readonly operations: Pick<PrivateOperations, "apply">;
  /** By their targets. The server has none yet. */
  readonly readers?: ReadonlyMap<string, RestrictedReader>;
  /** Calls a tool that is the plan's to call and of a connection of the run. Without it no connection is reached. */
  readonly callSource?: (call: Call) => Promise<JsonObject>;
}

/** A call with its place in the run and the instant at which it was issued, if core told them. */
interface IsolatedCall extends Call {
  readonly issued: IssuedCall | undefined;
}

/**
 * Decides on each new call of a test run that its plan does not answer. It is not given the host's own tools, so there
 * is none that a call could reach. A tool of the host's own acts on the run's private state, even if there is a reader
 * of its name. A tool of a source is read by its reader, or else called as in any other run if there is a `callSource`.
 *
 * A call that may not begin since somebody asked for the run to be cancelled waits as in any other run.
 */
export function isolatedCalls(isolating: Isolating): EdgeDecorator {
  return (caller, binding, tool) => {
    // Not taken from the terms, which could leave one out.
    const run = localTools.has(binding.target) ? actPrivately : readOutside;
    const edge = { caller, binding, recorded: storedTool(tool) };
    return {
      ...tool,
      execute: (input, signal, refuseStopped, issued) =>
        unlessRequested(isolating.fence, signal, () =>
          run(isolating, { ...edge, input, signal, refuseStopped, issued }),
        ),
    };
  };
}

async function actPrivately(isolating: Isolating, call: IsolatedCall) {
  const { binding, recorded, input, issued } = call;
  const { target } = binding;
  const tool = privateTools.get(target);
  const isOwn = isolating.terms.hosts.some(({ contract }) => contract.name === target);
  if (!tool || !isOwn || !issued || !isChosen(isolating, target)) {
    throw unavailable();
  }
  refuseOther(tool, recorded);
  await mayBegin(isolating, call);
  return isolating.operations.apply({ ...issued, tool: target, input }, () => {
    refuseEnded(isolating, call);
  });
}

async function readOutside(isolating: Isolating, call: IsolatedCall) {
  const { target } = call.binding;
  const { readers, callSource } = isolating;
  if (!isChosen(isolating, target) || !isConnected(isolating, target)) {
    throw unavailable();
  }
  const reader = readers?.get(target);
  if (!reader && callSource) {
    return callSource({ ...call, path: call.issued?.path });
  }
  await mayBegin(isolating, call);
  return execute(isolating, call, reader && { ...reader, execute: reader.read });
}

/** The caller has still to refuse a call that was stopped, right before it begins. */
async function mayBegin(isolating: Isolating, call: Call) {
  await stayOwner(isolating, call);
  refuseRevoked(isolating, call);
}

/** Whether the plan names exactly this target of a run that has a private state. */
const isChosen = ({ terms, live }: Isolating, target: string) => terms.state === "private" && live.includes(target);

/** Whether the run was admitted with a connection for the source of the target. */
function isConnected({ terms }: Isolating, target: string) {
  const pin = terms.sources.find(({ name }) => name === namespace(target));
  return !!pin && pin.identity !== null;
}
