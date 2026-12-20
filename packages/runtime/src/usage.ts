import type { Usage } from "@earendil-works/pi-ai";

import { type TokenUsage } from "./result.js";
import type { Turn } from "./runtime.js";

const counts = ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const;
const categories = [...counts, "cacheWrite1h", "reasoning", "imageOutput"] as const;
type Counters = Omit<TokenUsage, "complete">;

function valid(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}

function hasCounts(usage: Counters): usage is Required<Pick<Counters, (typeof counts)[number]>> {
  return counts.every(key => valid(usage[key]));
}

/** Copy only reported token counters. Cost and other provider fields stay private. */
export function attemptUsage(raw?: Partial<Usage>): TokenUsage | undefined {
  const counts: Counters = {};
  for (const key of categories) {
    const value = raw?.[key];
    if (valid(value)) counts[key] = value;
  }
  if (!Object.keys(counts).length) return;
  return hasCounts(counts) ? { ...counts, complete: true } : { ...counts, complete: false };
}

/** One accumulator per prompt. Pi reports the total separately from overlapping breakdowns. */
export function createUsage({ update, partialUsage }: Turn) {
  const totals: Counters = {};
  let complete = true;
  let reported = false;

  function report(usage?: Partial<Usage>) {
    if (!usage || !hasCounts(usage)) complete = false;
    if (!usage) return;
    for (const key of categories) {
      const value = usage[key];
      if (!valid(value)) continue;
      const sum = (totals[key] ?? 0) + value;
      if (!valid(sum)) {
        complete = false;
        continue;
      }
      totals[key] = sum;
      reported = true;
    }

    // A progress event requires both totals. Partial attempts still contribute
    // known tokens to the runtime counters without publishing a guessed value.
    const { input, cacheRead, cacheWrite, output } = usage;
    if (valid(input) && valid(cacheRead) && valid(cacheWrite) && valid(output)) {
      update({ type: "usage", input: input + cacheRead + cacheWrite, output });
    } else {
      const knownInput = [input, cacheRead, cacheWrite].filter(valid).reduce((sum, value) => sum + value, 0);
      partialUsage?.(knownInput, valid(output) ? output : 0);
    }
  }

  function summary(): { usage?: TokenUsage } {
    if (!reported) return {};
    if (complete && hasCounts(totals)) return { usage: { ...totals, complete: true } };
    return { usage: { ...totals, complete: false } };
  }

  return { report, summary };
}
