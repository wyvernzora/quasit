import { inferenceLimits, type InferenceDriverOptions } from "@quasit/driver-inference";

import type { WorkspaceConfig } from "./workspace-config.js";

/** The largest per-prompt ceiling the inference driver accepts. */
const maximum = 2147483647;

/** Each engine limit and the inference driver's per-prompt ceiling that would otherwise bind first. */
const ceilings = [
  ["timeoutMs", "timeoutMs"],
  ["maxModelRequests", "maxTurns"],
  ["maxToolCalls", "maxToolCalls"],
] as const;

/**
 * Raise the inference driver's ceilings to the limits the workspace sets, so the engine's run budget is the one that
 * binds, including when it is lower than the driver's defaults. A limit the workspace leaves unset is not passed.
 * `maxSessions` passes through as given.
 */
export function inferenceOptions({ limits, maxSessions }: WorkspaceConfig): InferenceDriverOptions {
  const raised: NonNullable<InferenceDriverOptions["limits"]> = {};
  for (const [engine, driver] of ceilings) {
    const value = limits[engine];
    if (value !== undefined) raised[driver] = Math.min(Math.max(inferenceLimits[driver], value), maximum);
  }
  return {
    ...(Object.keys(raised).length && { limits: raised }),
    ...(maxSessions !== undefined && { maxSessions }),
  };
}
