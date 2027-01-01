interface Counts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  /** Breakdowns overlap the primary counts. */
  cacheWrite1h?: number;
  reasoning?: number;
  imageOutput?: number;
}

/** A missing count means unknown. A partial report includes only observed counts. */
export type TokenUsage = (Counts & { complete: true }) | (Partial<Counts> & { complete: false });

/** The tokens that an attempt is charged for: the total it tells or the sum of its parts, whichever is larger. */
export function chargedTokens(usage: TokenUsage) {
  const { totalTokens, input, output, cacheRead, cacheWrite, cacheWrite1h, reasoning, imageOutput } = usage;
  const generated = Math.max(output ?? 0, (reasoning ?? 0) + (imageOutput ?? 0));
  const known = (input ?? 0) + generated + (cacheRead ?? 0) + Math.max(cacheWrite ?? 0, cacheWrite1h ?? 0);
  return Math.max(totalTokens ?? 0, known);
}
