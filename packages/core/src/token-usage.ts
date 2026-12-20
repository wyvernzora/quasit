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
