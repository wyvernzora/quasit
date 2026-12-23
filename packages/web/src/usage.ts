import type { Call, TokenUsage, UsageCategory } from "./trace.js";

/** The categories the run history records, the primary counts first, then the breakdowns that overlap them. */
export const categories: readonly UsageCategory[] = [
  "input",
  "output",
  "cacheRead",
  "cacheWrite",
  "totalTokens",
  "cacheWrite1h",
  "reasoning",
  "imageOutput",
];

const primary = categories.slice(0, 5);

/**
 * Two reports added, category by category, as the run history adds them: a category either one reports is kept, and
 * the sum is complete only when both are and both have every primary count.
 */
export function addUsage(previous: TokenUsage | undefined, next: TokenUsage): TokenUsage {
  const totals: Partial<Record<UsageCategory, number>> = {};
  for (const key of categories) {
    const [before, value] = [previous?.[key], next[key]];
    if (before !== undefined || value !== undefined) totals[key] = (before ?? 0) + (value ?? 0);
  }
  const whole = (usage: TokenUsage) => usage.complete && primary.every(key => usage[key] !== undefined);
  return { ...totals, complete: (previous === undefined || whole(previous)) && whole(next) };
}

const below = (call: Call): Call[] => [call, ...call.children.flatMap(below)];

/**
 * The usage of a call and every call below it, each finish's report added once, or undefined when none reported any.
 * It is incomplete while a call below has not finished, since that call's report is still missing, and when
 * `incompleteTail` says the end of the trace may be missing.
 */
export function subtreeUsage(call: Call, incompleteTail = false): TokenUsage | undefined {
  const calls = below(call);
  const sum = calls.reduce<TokenUsage | undefined>(
    (total, one) => (one.usage ? addUsage(total, one.usage) : total),
    undefined,
  );
  const open = incompleteTail || calls.some(one => one.status === "running" || one.status === "unfinished");
  return sum && open ? { ...sum, complete: false } : sum;
}

/** The rows of a usage table: each category either report has, with each report's count or undefined when unknown. */
export function usageRows(own: TokenUsage | undefined, subtree: TokenUsage | undefined) {
  return categories
    .filter(key => own?.[key] !== undefined || subtree?.[key] !== undefined)
    .map(key => [key, own?.[key], subtree?.[key]] as const);
}

/** What the conversation and the retries say about the model requests a call made, which the trace does not count. */
export function requestNotes(call: Call) {
  const replies = call.messages.filter(message => message.role === "assistant").length;
  const provider = call.retries.filter(reason => reason === "provider").length;
  return { replies, provider };
}
