import type { TokenUsage } from "../token-usage.js";

const primary = ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const;
const categories = [...primary, "cacheWrite1h", "reasoning", "imageOutput"] as const;
type Counts = Omit<TokenUsage, "complete">;
type Category = (typeof categories)[number];

function hasCounts(usage: Counts): usage is Required<Pick<Counts, (typeof primary)[number]>> {
  return primary.every(key => usage[key] !== undefined);
}

/** Fold attempt deltas once, only on the invocation that reported them. */
export function addUsage(previous: TokenUsage | undefined, attempt: TokenUsage): TokenUsage {
  const totals: Counts = {};
  let complete = previous?.complete !== false && attempt.complete && hasCounts(attempt);
  for (const key of categories) {
    const before = previous?.[key];
    if (!addCount(totals, key, before, attempt[key])) {
      complete = false;
    }
  }
  if (complete && hasCounts(totals)) {
    return { ...totals, complete: true };
  }
  return { ...totals, complete: false };
}

/** Add one category's count of an attempt to the totals, or return false when it is not a count that adds up. */
function addCount(totals: Counts, key: Category, before: number | undefined, value: number | undefined) {
  if (before !== undefined) {
    totals[key] = before;
  }
  if (value === undefined) {
    return true;
  }
  if (!Number.isSafeInteger(value) || value < 0 || !Number.isSafeInteger((before ?? 0) + value)) {
    return false;
  }
  totals[key] = (before ?? 0) + value;
  return true;
}
