import type { CellLimits } from "./cell.js";
import { codes, QuasitError } from "./errors.js";

export const defaults: Readonly<CellLimits> = {
  timeoutMs: 1800000,
  maxDepth: 16,
  maxConcurrency: 8,
  maxToolCalls: 128,
  maxModelRequests: 64,
  maxTokens: 1000000,
  maxBytes: 1048576,
};

/** Hosts set ceilings. Manifests may only lower the capacity still available. */
export function limitsFor(request: Partial<CellLimits> = {}, ceiling?: CellLimits): CellLimits {
  const result = { ...defaults };
  for (const key of Object.keys(result) as (keyof CellLimits)[]) {
    const value = request[key] ?? ceiling?.[key] ?? result[key];
    if (!Number.isSafeInteger(value) || value < 0) throw new QuasitError(codes.invalid, "Invalid limit: " + key);
    result[key] = Math.min(value, ceiling?.[key] ?? value);
  }
  return result;
}
