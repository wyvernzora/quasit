import { hourMs } from "../../../engine/token-counts.js";

/** One model request that was let through, as it was reserved and settled. */
export interface SpendSample {
  /** The execution that made the request, which is not the one that a replay of it is shown in. */
  readonly execution: { readonly kind: "run" | "poll"; readonly id: string };
  readonly path: string;
  readonly attempt: number;
  /** When the request was made, in epoch milliseconds. */
  readonly at: number;
  /** Absent for as long as nobody knows what the request used. */
  readonly usedTokens?: number;
}

export interface SpendHour {
  /** The start of a whole UTC hour, in epoch milliseconds. */
  readonly from: number;
  readonly requests: number;
  /** Absent when no request of the hour has a known use, which is not a use of zero. */
  readonly tokens?: number;
  /** Whether `tokens` holds the undisputed use of every request. */
  readonly complete: boolean;
}

interface Spent extends Pick<SpendSample, "at" | "usedTokens"> {
  readonly isDisputed: boolean;
}

/** Hours with requests, oldest first. Each request counts once, in the hour of its first sample. */
export function spendByHour(samples: readonly SpendSample[]): SpendHour[] {
  const requests = new Map<string, Spent>();
  for (const sample of samples) {
    const { execution, path, attempt } = sample;
    const key = JSON.stringify([execution.kind, execution.id, path, attempt]);
    const known = requests.get(key);
    requests.set(key, known ? restated(known, sample) : { ...sample, isDisputed: false });
  }
  const hours = new Map<number, SpendHour>();
  for (const spent of requests.values()) {
    const from = Math.floor(spent.at / hourMs) * hourMs;
    hours.set(from, withRequest(hours.get(from) ?? { from, requests: 0, complete: true }, spent));
  }
  return [...hours.values()].sort((a, b) => a.from - b.from);
}

function restated(known: Spent, { at, usedTokens = known.usedTokens }: SpendSample): Spent {
  const tokens = known.usedTokens ?? usedTokens;
  return {
    at: known.at,
    ...(tokens !== undefined && { usedTokens: tokens }),
    isDisputed: known.isDisputed || at !== known.at || usedTokens !== tokens,
  };
}

function withRequest(hour: SpendHour, { usedTokens, isDisputed }: Spent): SpendHour {
  return {
    ...hour,
    requests: hour.requests + 1,
    ...(usedTokens !== undefined && { tokens: (hour.tokens ?? 0) + usedTokens }),
    complete: hour.complete && usedTokens !== undefined && !isDisputed,
  };
}
