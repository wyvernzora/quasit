import type { InferenceDriverOptions } from "@quasit/driver-inference";

/** The largest per-prompt ceiling the inference driver accepts. */
const maximum = 2147483647;

/**
 * Open the inference driver with its per-prompt ceilings that a run's limits also bound at the largest it accepts, so
 * the engine's run budget is the one that binds, whatever limits the settings set now or later. `maxSessions` passes
 * through as given.
 */
export function inferenceOptions(maxSessions: number | undefined): InferenceDriverOptions {
  return {
    limits: { timeoutMs: maximum, maxTurns: maximum, maxToolCalls: maximum },
    ...(maxSessions !== undefined && { maxSessions }),
  };
}
