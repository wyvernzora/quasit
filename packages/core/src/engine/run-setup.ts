import { isDeepStrictEqual } from "node:util";

import { hostRegistry } from "../bind/tools.js";
import { codes, QuasitError } from "../errors.js";
import type { HostTool } from "../invocation/interface.js";
import { callModes, type CallModes } from "../test-run/plan.js";
import { toolRegistry } from "../tools/source.js";

import type { EngineOptions, InvokeOptions } from "./interface.js";

/** What every call of a run shares: the host's callbacks and, in a test run, its rule. */
export type RunContext = Pick<InvokeOptions, "onUncertainEffect" | "onEvent"> & {
  readonly onCleanupError?: EngineOptions["onCleanupError"] | undefined;
  readonly modes?: CallModes | undefined;
};

/**
 * The engine's host tools with the run's own in place of those of the same name. A run's tool replaces one the engine
 * has, with exactly its contract and schema tier, so the policy and every bind rule see what a run without it sees.
 */
function runTools(hosts: ReadonlyMap<string, HostTool>, own: readonly HostTool[]) {
  const merged = new Map(hosts);
  for (const [name, tool] of hostRegistry(own)) {
    const base = hosts.get(name);
    if (!base || !isDeepStrictEqual(base.contract, tool.contract) || base.schemaTier !== tool.schemaTier) {
      throw new QuasitError(codes.invalid, "A run's own tool replaces no engine tool of its contract: " + name);
    }
    merged.set(name, tool);
  }
  return merged;
}

/**
 * The engine's tools, and what each run binds and dispatches with: the run's own sources, when it names them, in place
 * of the engine's. A malformed request fails its run with `invalid`.
 */
export function engineTools(tools: readonly HostTool[], sources: Parameters<typeof toolRegistry>[1]) {
  const engine = toolRegistry(tools, sources);
  return (request: InvokeOptions) => {
    const registry = request.sources ? toolRegistry(tools, request.sources) : engine;
    return {
      sources: registry.sources,
      hosts: request.tools ? runTools(registry.hosts, request.tools) : registry.hosts,
      // Only a run without `test` is not a test run. Any other value is a plan, or the run is refused.
      modes: request.test === undefined ? undefined : callModes(request.test),
    };
  };
}

// Every option, which the type checks, so one added to InvokeOptions is read too.
const every = {
  revision: 0,
  record: 0,
  signal: 0,
  onUncertainEffect: 0,
  onEvent: 0,
  test: 0,
  tools: 0,
  tasks: 0,
  sources: 0,
  workflow: 0,
  origin: 0,
  failedRun: 0,
} as const;
const optionKeys = Object.keys(every satisfies Record<keyof InvokeOptions, 0>) as (keyof InvokeOptions)[];

/**
 * Read each option once, wherever the host defined it, into a plain copy that host code can no longer change. `null`
 * reads as no options.
 */
export function readOptions(options: InvokeOptions | null): InvokeOptions {
  const read: Record<string, unknown> = {};
  for (const key of optionKeys) {
    const value = options?.[key];
    if (value !== undefined) {
      read[key] = value;
    }
  }
  return read;
}
