import type { EngineOptions, InvokeOptions } from "./engine.js";
import type { HostTool } from "./invocation.js";
import { callModes, type CallModes } from "./test-plan.js";
import { toolRegistry } from "./tool-source.js";

/** What every call of a run shares: the host's callbacks and, in a test run, its rule. */
export type RunContext = Pick<InvokeOptions, "onUncertainEffect" | "onEvent"> & {
  readonly onCleanupError?: EngineOptions["onCleanupError"] | undefined;
  readonly modes?: CallModes | undefined;
};

/** The engine's tools, and what each run binds and dispatches with. A malformed request fails its run with `invalid`. */
export function engineTools(tools: readonly HostTool[], sources: Parameters<typeof toolRegistry>[1]) {
  const registry = toolRegistry(tools, sources);
  return (request: InvokeOptions) => ({
    sources: registry.sources,
    hosts: registry.hosts,
    // Only a run without `test` is not a test run. Any other value is a plan, or the run is refused.
    modes: request.test === undefined ? undefined : callModes(request.test),
  });
}

// Every option, which the type checks, so one added to InvokeOptions is read too.
const every = { revision: 0, record: 0, signal: 0, onUncertainEffect: 0, onEvent: 0, test: 0 } as const;
const optionKeys = Object.keys(every satisfies Record<keyof InvokeOptions, 0>) as (keyof InvokeOptions)[];

/**
 * Read each option once, wherever the host defined it, into a plain copy that host code can no longer change. `null`
 * reads as no options.
 */
export function readOptions(options: InvokeOptions | null): InvokeOptions {
  const read: Record<string, unknown> = {};
  for (const key of optionKeys) {
    const value = options?.[key];
    if (value !== undefined) read[key] = value;
  }
  return read;
}
