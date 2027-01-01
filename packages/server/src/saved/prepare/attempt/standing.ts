import type { UnavailableReason } from "../outcome.js";

const longestDelayMs = 60_000;

/** How long to wait after each failure in a row, the last one also after every failure that follows. */
export const retryDelaysMs: readonly number[] = [1_000, 5_000, longestDelayMs];

export const delayAfter = (failures: number) => retryDelaysMs[failures - 1] ?? longestDelayMs;

/** `abandoned` is of an attempt that did not say how it ended, as when its server was killed. */
export type FailureReason = UnavailableReason | "abandoned";

/** An attempt as it is stored, with what the database's clock says. */
export interface StoredAttempt {
  readonly isClaimed: boolean;
  readonly failures: number;
  readonly reason: FailureReason | null;
  readonly retryAt: number | null;
  readonly now: number;
}

/** The failures in a row, with the reason of the last. */
export interface Failures {
  readonly failures: number;
  readonly reason: FailureReason | null;
}

/** The version was not prepared, and nothing is known of it. */
export interface Unavailable {
  readonly state: "unavailable";
  readonly reason: FailureReason;
  /** From when on it is tried again if someone asks, in the database's epoch milliseconds. Absent if nothing was counted. */
  readonly retryAt?: number;
}

/**
 * Whether a version can be claimed now, with the failures before, or why it cannot. A claim holds here whatever the
 * clock says, since `expireClaim` has just ended any that ran out.
 */
export function standingOf(
  stored: StoredAttempt | undefined,
): ({ readonly state: "free" } & Failures) | { readonly state: "busy" } | Unavailable {
  if (!stored) {
    return { state: "free", failures: 0, reason: null };
  }
  if (stored.isClaimed) {
    return { state: "busy" };
  }
  const { failures, reason, retryAt } = stored;
  return reason !== null && retryAt !== null && retryAt > stored.now
    ? { state: "unavailable", reason, retryAt }
    : { state: "free", failures, reason };
}
