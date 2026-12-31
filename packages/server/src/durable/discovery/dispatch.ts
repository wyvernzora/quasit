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
import { UnknownCommitError } from "../../store/lock/decision.js";
import { type Edge, type LocalUse, usableEffect } from "../admission/graph.js";
import { decide, type DescribedTool, storedTool } from "../admission/terms.js";
import { type LocalChanges, PermissionLostError } from "../changes/make.js";
import { OwnerLostError } from "../changes/owner.js";
import type { Stop } from "../host/attempt.js";
import { refuseOver, type RunClock } from "../host/clock.js";
import type { SourcePin, StoredTool, Terms } from "../frames/kinds.js";

import { heldSource, listTools } from "./ask.js";
import { unavailable } from "./sources.js";

export interface Dispatching extends LocalUse {
  readonly terms: Terms;
  /**
   * The host's own tools as they are now, but those that change what it stores. A test run gets none of them, but an
   * empty key-value store of its own.
   */
  readonly tools: readonly HostTool[];
  /** Those that change what the host stores. Without them no call does. */
  readonly changes?: LocalChanges | undefined;
  readonly connections: Pick<ConnectionHolder, "acquire">;
  readonly policy: ToolPolicy;
  /** A test run executes no tool of a source, whatever its plan makes live. Its discovery still asks the sources. */
  readonly isTest: boolean;
  /** Rejects when another execution owns the run, its time is over or the runs close. */
  readonly checkOwner: () => Promise<void>;
  /** What is left of the run's time. */
  readonly clock: RunClock;
  readonly stop: Stop;
}

interface Call extends Edge {
  readonly recorded: StoredTool;
  readonly input: JsonObject;
  readonly signal: AbortSignal;
  /** Throws once the task that calls was stopped or its own time is over, also before `signal` tells. */
  readonly refuseStopped: () => void;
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
    return {
      ...tool,
      execute: (input, signal, refuseStopped) => run(dispatching, { ...edge, input, signal, refuseStopped }),
    };
  };
}

async function callOwn(dispatching: Dispatching, call: Call) {
  const { target } = call.binding;
  const effect = usableEffect(target, dispatching);
  if (!effect) {
    throw unavailable();
  }
  await stayOwner(dispatching);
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
    if (error instanceof OwnerLostError) {
      // The library says which of its errors this is.
      await stayOwner(dispatching);
    }
    if (error instanceof OwnerLostError || error instanceof UnknownCommitError) {
      dispatching.stop(error);
    }
    throw error;
  }
}

async function callSource(dispatching: Dispatching, call: Call) {
  const name = namespace(call.binding.target);
  const pin = dispatching.terms.sources.find(source => source.name === name);
  if (dispatching.isTest || !pin) {
    throw unavailable();
  }
  await stayOwner(dispatching);
  refuseRevoked(dispatching, call);
  refuseEnded(dispatching, call);
  return callHeld(dispatching, call, pin);
}

/** List and call over one lease, which is held until both have ended, however late. */
async function callHeld(dispatching: Dispatching, call: Call, { name, identity }: SourcePin) {
  const lease = dispatching.connections.acquire();
  try {
    const source = identity !== null && lease.identity(name) === identity ? heldSource(lease, name) : undefined;
    if (!source) {
      throw unavailable();
    }
    refuseEnded(dispatching, call);
    const tools = await listTools(source, call.signal).catch(() => {
      throw unavailable();
    });
    // Again, since the run, the settings and the policy can have changed while the source answered.
    await stayOwner(dispatching);
    refuseRevoked(dispatching, call);
    return await execute(dispatching, call, lease.isCurrent(name) ? tools.get(call.binding.target) : undefined);
  } finally {
    lease.release();
  }
}

/** Refuse a call that the policy does not grant to its binding now, whatever was recorded. */
function refuseRevoked({ policy }: Dispatching, call: Call) {
  if (!isGranted(policy, call)) {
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

/**
 * Refuse a call that nobody waits for any more, or once the time of its run or of the task that makes it is over. It
 * comes right before anything goes out for the call, since a policy or a connection can take time or close the runs. A
 * task whose own time is over ends alone, so this does not stop the run.
 */
function refuseEnded({ clock }: Dispatching, { signal, refuseStopped }: Call) {
  signal.throwIfAborted();
  refuseOver(clock);
  refuseStopped();
}

/** Execute the tool if it is what was recorded and the call may still begin. Nothing is awaited before that. */
function execute(dispatching: Dispatching, call: Call, tool: HostTool | undefined) {
  const { recorded, input, signal } = call;
  if (!tool) {
    throw unavailable();
  }
  refuseOther(tool, recorded);
  refuseEnded(dispatching, call);
  return tool.execute(input, signal);
}

function refuseOther(tool: DescribedTool, recorded: StoredTool) {
  if (!isDeepStrictEqual(storedTool(tool), recorded)) {
    throw unavailable();
  }
}

/** Core would keep what a tool throws as the call's outcome, so a run that may have another owner is stopped as well. */
async function stayOwner({ checkOwner, stop }: Dispatching) {
  try {
    await checkOwner();
  } catch (error) {
    stop(error);
    throw error;
  }
}
