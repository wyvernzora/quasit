import { type EdgeDecorator, type HostTool, namespace } from "@quasit/core";

import { localTools } from "../../engine/tools/local.js";
import { type DescribedTool, storedTool } from "../admission/terms.js";

import { type Call, execute, type Guards, refuseEnded, refuseRevoked, stayOwner } from "./guards.js";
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
  /** By their targets. The server has none yet, so its test runs reach nothing outside of them. */
  readonly readers?: ReadonlyMap<string, RestrictedReader>;
}

/**
 * Decides on each new call of a test run that its plan does not answer. It is given neither the host's own tools nor its
 * connections, so there is none that a call could reach. A tool of the host's own is refused even if there is a reader
 * of its name.
 */
export function isolatedCalls(isolating: Isolating): EdgeDecorator {
  return (caller, binding, tool) => {
    const edge = { caller, binding, recorded: storedTool(tool) };
    return {
      ...tool,
      execute: (input, signal, refuseStopped) => readOutside(isolating, { ...edge, input, signal, refuseStopped }),
    };
  };
}

async function readOutside(isolating: Isolating, call: Call) {
  const { target } = call.binding;
  const reader = isolating.readers?.get(target);
  if (!reader || !mayReadOutside(isolating, target)) {
    throw unavailable();
  }
  await stayOwner(isolating);
  refuseRevoked(isolating, call);
  refuseEnded(isolating, call);
  return execute(isolating, call, { ...reader, execute: reader.read });
}

/**
 * Whether the plan names exactly this target and the run was admitted with a connection for its source. Which tools are
 * the host's own is not taken from the terms, which could leave one out.
 */
function mayReadOutside({ terms, live }: Isolating, target: string) {
  const pin = terms.sources.find(({ name }) => name === namespace(target));
  return (
    terms.state === "private" && live.includes(target) && !localTools.has(target) && !!pin && pin.identity !== null
  );
}
