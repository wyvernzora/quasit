import type { TokenUsage } from "../token-usage.js";

const primary = ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const;
const categories = [...primary, "cacheWrite1h", "reasoning", "imageOutput"] as const;
type Counts = Omit<TokenUsage, "complete">;

function hasCounts(usage: Counts): usage is Required<Pick<Counts, (typeof primary)[number]>> {
  return primary.every(key => usage[key] !== undefined);
}

/** Fold attempt deltas once, only on the invocation that reported them. */
export function addUsage(previous: TokenUsage | undefined, attempt: TokenUsage): TokenUsage {
  const totals: Counts = {};
  let complete = previous?.complete !== false && attempt.complete && hasCounts(attempt);
  for (const key of categories) {
    const before = previous?.[key];
    if (before !== undefined) totals[key] = before;
    const value = attempt[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 0 || !Number.isSafeInteger((before ?? 0) + value)) {
      complete = false;
      continue;
    }
    totals[key] = (before ?? 0) + value;
  }
  if (complete && hasCounts(totals)) return { ...totals, complete: true };
  return { ...totals, complete: false };
}
