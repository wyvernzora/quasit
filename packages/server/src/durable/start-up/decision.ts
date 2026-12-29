export interface StartUpOptions {
  /** Hold the runs whatever their state, for an operator to look at them. */
  readonly hold?: boolean;
}

/** Why the library is not launched, with the runs concerned. */
export interface Hold {
  readonly reason: keyof typeof holdReasons;
  readonly runs: readonly string[];
}

export const holdReasons = {
  requested: "they were asked to be",
} as const;

/** Decide whether to hold the runs instead of launching the library. */
export function reasonToHold({ hold }: StartUpOptions): Hold | undefined {
  return hold ? { reason: "requested", runs: [] } : undefined;
}
