import { isDeepStrictEqual } from "node:util";

import {
  type EdgeDecorator,
  type HostTool,
  inMemoryKeyValueStore,
  type JsonObject,
  namespace,
  type ToolPolicy,
} from "@quasit/core";

import type { ConnectionHolder } from "../../connections/holder.js";
import { keyValueTools } from "../../engine/tools/key-value.js";
import { writingTools } from "../../engine/tools/writers.js";
import type { Edge } from "../admission/graph.js";
import { decide, storedTool } from "../admission/terms.js";
import type { SourcePin, StoredTool, Terms } from "../frames/kinds.js";

import { listTools } from "./ask.js";
import { unavailable } from "./sources.js";

export interface Dispatching {
  readonly terms: Terms;
  /** The host's own tools as they are now. A test run gets none of them, but an empty key-value store of its own. */
  readonly tools: readonly HostTool[];
  readonly connections: Pick<ConnectionHolder, "acquire">;
  readonly policy: ToolPolicy;
  /** A test run executes no tool of a source, whatever its plan makes live. Its discovery still asks the sources. */
  readonly isTest: boolean;
  /** Rejects when another execution owns the run. */
  readonly checkOwner: () => Promise<void>;
  /** Ends the evaluation with an error that is no outcome of the call. */
  readonly stop: (error: unknown) => void;
}

interface Call extends Edge {
  readonly recorded: StoredTool;
  readonly input: JsonObject;
  readonly signal: AbortSignal;
}

/**
 * Runs each new call by what the server has now, if that is still what was recorded and the policy still grants it to
 * this one binding. Core asks for no call that has a saved result or that a test plan answers or refuses.
 */
export function liveCalls(given: Dispatching): EdgeDecorator {
  const dispatching = given.isTest ? { ...given, tools: keyValueTools(inMemoryKeyValueStore()) } : given;
  const own = new Set(given.terms.hosts.map(({ contract }) => contract.name));
  return (caller, binding, tool) => {
    const run = own.has(binding.target) ? callOwn : callSource;
    const edge = { caller, binding, recorded: storedTool(tool) };
    return { ...tool, execute: (input, signal) => run(dispatching, { ...edge, input, signal }) };
  };
}

async function callOwn(dispatching: Dispatching, call: Call) {
  await stayOwner(dispatching);
  refuseRevoked(dispatching, call);
  const { target } = call.binding;
  return execute(
    call,
    dispatching.tools.find(({ contract }) => contract.name === target),
  );
}

async function callSource(dispatching: Dispatching, call: Call) {
  const name = namespace(call.binding.target);
  const pin = dispatching.terms.sources.find(source => source.name === name);
  if (dispatching.isTest || !pin) {
    throw unavailable();
  }
  await stayOwner(dispatching);
  // Before a source is asked for a call that nobody waits for any more.
  call.signal.throwIfAborted();
  refuseRevoked(dispatching, call);
  return callHeld(dispatching, call, pin);
}

/** List and call over one lease, which is held until both have ended, however late. */
async function callHeld(dispatching: Dispatching, call: Call, { name, identity }: SourcePin) {
  const lease = dispatching.connections.acquire();
  try {
    if (identity === null || lease.identity(name) !== identity) {
      throw unavailable();
    }
    const tools = await listTools(lease, name, call.signal).catch(() => {
      throw unavailable();
    });
    // Again, since the run, the settings and the policy can have changed while the source answered.
    await stayOwner(dispatching);
    refuseRevoked(dispatching, call);
    return await execute(call, lease.isCurrent(name) ? tools.get(call.binding.target) : undefined);
  } finally {
    lease.release();
  }
}

/** Refuse a call that the policy does not grant to its binding now, whatever was recorded. */
function refuseRevoked({ policy }: Dispatching, call: Call) {
  if (writingTools.has(call.recorded.contract.name) || !isGranted(policy, call)) {
    throw unavailable();
  }
}

/** A policy that throws grants nothing. What it threw is not told to the task, which would record it. */
function isGranted(policy: ToolPolicy, call: Call) {
  try {
    return decide(policy, call, { kind: "host", contract: call.recorded.contract }).allowed;
  } catch {
    return false;
  }
}

/** Execute the tool if it is what was recorded and the call has not been stopped. Nothing is awaited before that. */
function execute({ recorded, input, signal }: Call, tool: HostTool | undefined) {
  signal.throwIfAborted();
  if (!tool || !isDeepStrictEqual(storedTool(tool), recorded)) {
    throw unavailable();
  }
  return tool.execute(input, signal);
}

/** Core would keep what a tool throws as the call's outcome, so a run that lost its owner is stopped as well. */
async function stayOwner({ checkOwner, stop }: Dispatching) {
  try {
    await checkOwner();
  } catch (error) {
    stop(error);
    throw error;
  }
}
