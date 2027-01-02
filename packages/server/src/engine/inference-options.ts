import type { InferenceDriverOptions } from "@quasit/driver-inference";

/** The longest timer that Node accepts, and the largest ceiling that the inference driver takes for a prompt. */
export const unbounded = 2147483647;

/**
 * Open the inference driver with its per-prompt ceilings that a run's limits also bound at the largest it accepts, so
 * the engine's run budget is the one that binds, whatever limits the settings set now or later. `maxSessions` passes
 * through as given.
 */
export function inferenceOptions(maxSessions: number | undefined): InferenceDriverOptions {
  return {
    limits: { timeoutMs: unbounded, maxTurns: unbounded, maxToolCalls: unbounded },
    ...(maxSessions !== undefined && { maxSessions }),
  };
}
