import type { Usage } from "@earendil-works/pi-ai";

import { type TokenUsage } from "../driver/result.js";
import type { Turn } from "../driver/runtime.js";

const counts = ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const;
const categories = [...counts, "cacheWrite1h", "reasoning", "imageOutput"] as const;
type Counters = Omit<TokenUsage, "complete">;

function valid(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}

function hasCounts(usage: Counters): usage is Required<Pick<Counters, (typeof counts)[number]>> {
  return counts.every(key => valid(usage[key]));
}

/** Cost and other provider fields stay private. */
export function attemptUsage(raw?: Partial<Usage>): TokenUsage {
  const copied: Counters = {};
  for (const key of categories) {
    const value = raw?.[key];
    if (valid(value)) {
      copied[key] = value;
    }
  }
  return hasCounts(copied) ? { ...copied, complete: true } : { ...copied, complete: false };
}

interface Tally {
  totals: Counters;
  complete: boolean;
  reported: boolean;
}

function addToTally(tally: Tally, usage: Partial<Usage>) {
  for (const key of categories) {
    const value = usage[key];
    if (!valid(value)) {
      continue;
    }
    const sum = (tally.totals[key] ?? 0) + value;
    if (!valid(sum)) {
      tally.complete = false;
      continue;
    }
    tally.totals[key] = sum;
    tally.reported = true;
  }
}

// A progress event requires both totals. Partial attempts still contribute
// known tokens to the runtime counters without publishing a guessed value.
function publishUsage(
  { update, partialUsage }: { update: Turn["update"]; partialUsage: Turn["partialUsage"] },
  { input, cacheRead, cacheWrite, output }: Partial<Usage>,
) {
  if (valid(input) && valid(cacheRead) && valid(cacheWrite) && valid(output)) {
    update({ type: "usage", input: input + cacheRead + cacheWrite, output });
  } else {
    const knownInput = [input, cacheRead, cacheWrite].filter(valid).reduce((sum, value) => sum + value, 0);
    partialUsage?.(knownInput, valid(output) ? output : 0);
  }
}

/** Pi reports the total separately from overlapping breakdowns. */
export function createUsage({ update, partialUsage }: Turn) {
  const tally: Tally = { totals: {}, complete: true, reported: false };

  function report(usage?: Partial<Usage>) {
    if (!usage || !hasCounts(usage)) {
      tally.complete = false;
    }
    if (!usage) {
      return;
    }
    addToTally(tally, usage);
    publishUsage({ update, partialUsage }, usage);
  }

  function summary(): { usage?: TokenUsage } {
    const { totals, complete, reported } = tally;
    if (!reported) {
      return {};
    }
    if (complete && hasCounts(totals)) {
      return { usage: { ...totals, complete: true } };
    }
    return { usage: { ...totals, complete: false } };
  }

  return { report, summary };
}
