import type { TaskLimits } from "../task/manifest.js";
import { codes, QuasitError } from "../errors.js";

export const defaults: Readonly<TaskLimits> = {
  timeoutMs: 1800000,
  maxDepth: 16,
  maxConcurrency: 8,
  maxToolCalls: 100000,
  maxModelRequests: 10000,
  maxTokens: 100000000,
  maxBytes: 67108864,
};

/** Hosts set ceilings. Manifests may only lower the capacity still available. */
export function limitsFor(request: Partial<TaskLimits> = {}, ceiling?: TaskLimits): TaskLimits {
  const result = { ...defaults };
  for (const key of Object.keys(result) as (keyof TaskLimits)[]) {
    const value = request[key] ?? ceiling?.[key] ?? result[key];
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new QuasitError(codes.invalid, "Invalid limit: " + key);
    }
    result[key] = Math.min(value, ceiling?.[key] ?? value);
  }
  return result;
}

/** The ceilings of each run: fixed ones are checked once, now, and a function's are read as each run starts. */
export function ceilingsOf(limits?: Partial<TaskLimits> | (() => Partial<TaskLimits>)): () => TaskLimits {
  if (typeof limits === "function") {
    return () => limitsFor(limits());
  }
  const fixed = limitsFor(limits);
  return () => fixed;
}
