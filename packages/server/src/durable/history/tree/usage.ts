import type { TokenUsage } from "@quasit/core";

import type { AttemptUsage } from "./facts.js";

const categories = [
  "input",
  "output",
  "cacheRead",
  "cacheWrite",
  "totalTokens",
  "cacheWrite1h",
  "reasoning",
  "imageOutput",
] as const satisfies readonly (keyof TokenUsage)[];

type Counts = Partial<Record<(typeof categories)[number], number>>;

/** The attempts of one invocation, by number. One that is undefined was made, or may have been, with unknown usage. */
export type Attempts = Map<number, TokenUsage | undefined>;

/** Whether the usage agrees with what is known of the attempt. If not, the first report stands. */
export function takeAttempt(attempts: Attempts, { attempt, usage }: AttemptUsage) {
  const known = attempts.get(attempt);
  if (!known || !usage) {
    attempts.set(attempt, known ?? usage);
    return true;
  }
  if (known.complete !== usage.complete) {
    // A part can be told before the whole is known, which then corrects it.
    attempts.set(attempt, known.complete ? known : usage);
    return true;
  }
  const agrees = categories.every(
    key => known[key] === undefined || usage[key] === undefined || known[key] === usage[key],
  );
  if (agrees) {
    attempts.set(attempt, { ...known, ...usage });
  }
  return agrees;
}

/** The sum over invocations. `isSettled` says that no attempt is missing from them and none can follow. */
export function totalUsage(invocations: readonly Attempts[], isSettled: boolean): TokenUsage | undefined {
  const reports = invocations.flatMap(attempts => [...attempts.values()]);
  if (isSettled && reports.length === 0) {
    return undefined;
  }
  const totals: Counts = {};
  for (const usage of reports) {
    addCounts(totals, usage ?? {});
  }
  const complete = isSettled && reports.every(usage => usage?.complete);
  // Complete reports have every primary count, and so does their sum.
  return { ...totals, complete } as TokenUsage;
}

function addCounts(totals: Counts, usage: Counts) {
  for (const key of categories) {
    const count = usage[key];
    if (count !== undefined) {
      totals[key] = (totals[key] ?? 0) + count;
    }
  }
}

/** Whether the numbers are the whole ones from zero without a gap, so that no attempt is unknown. */
export function isUnbroken(attempts: Attempts) {
  return [...attempts.keys()].every(attempt => Number.isInteger(attempt) && attempt >= 0 && attempt < attempts.size);
}
