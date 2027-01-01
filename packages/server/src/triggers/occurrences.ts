import type { Cron } from "croner";

/** How far, in milliseconds, a due time may lie from the time it is observed at. */
const toleranceMs = 30_000;

/** A timer as it was set for a workflow. A rename keeps both, and what changes when it fires advances the generation. */
export interface TimerIdentity {
  readonly workflowId: string;
  readonly generation: number;
}

/** Instants in milliseconds since the Unix epoch, all by the caller's one clock. */
export interface OccurrenceBounds {
  readonly now: number;
  /** When the timer's generation took effect. An earlier time is not its to fire. */
  readonly effectiveAt: number;
  /** The latest due time decided for the workflow under any generation, one skipped as busy included. */
  readonly lastDecidedAt?: number | undefined;
  /** Every due time up to this one was given up. */
  readonly discardedThrough?: number | undefined;
}

/** Whether a timer that fired is still the workflow's. `enabled` is undefined where the workflow has no enabled timer. */
export function isCurrentTimer(fired: TimerIdentity, enabled: TimerIdentity | undefined) {
  return enabled?.workflowId === fired.workflowId && enabled.generation === fired.generation;
}

/**
 * Whether a due time is neither stale nor too far ahead at `observedAt`. Those ahead pass because the clock that
 * observes can be behind the one that chose the time. It is no leave to fire early: `dueOccurrence` returns none ahead.
 */
export function isTimely(dueAt: number, observedAt: number) {
  const ageMs = observedAt - dueAt;
  return -toleranceMs < ageMs && ageMs <= toleranceMs;
}

/** The latest whole millisecond that is stale at `now` by `isTimely`. */
export const latestStale = (now: number) => Math.ceil(now - toleranceMs) - 1;

/** Whether the schedule names the time. Croner looks after the time it is given. */
export const namesTime = (schedule: Cron, at: number) => schedule.nextRun(new Date(at - 1))?.getTime() === at;

/** Why a schedule does not fire for a time that it names, whatever the time is now. */
export type Suppression = "not_in_effect" | "passed" | "discarded";

/** What keeps the workflow from firing for the time, if anything does. */
export function suppressionOf(dueAt: number, bounds: Omit<OccurrenceBounds, "now">): Suppression | undefined {
  const { effectiveAt, lastDecidedAt = -Infinity, discardedThrough = -Infinity } = bounds;
  if (dueAt < effectiveAt) {
    return "not_in_effect";
  }
  if (dueAt <= lastDecidedAt) {
    return "passed";
  }
  return dueAt <= discardedThrough ? "discarded" : undefined;
}

/**
 * The time that a schedule from `scheduleOf` is to fire for at `now`, whether its timer woke on time, late or after a
 * restart, or undefined if there is none. Its times are whole minutes, so at most one is recent enough and the first
 * that croner finds is the latest. If that one is decided, no earlier one stands in for it.
 */
export function dueOccurrence(schedule: Cron, bounds: OccurrenceBounds): number | undefined {
  const { now } = bounds;
  // Croner looks after the time it is given, so this starts just before the oldest that is recent enough.
  const dueAt = schedule.nextRun(new Date(now - toleranceMs - 1))?.getTime();
  if (dueAt === undefined || dueAt > now || !isTimely(dueAt, now)) {
    return undefined;
  }
  return suppressionOf(dueAt, bounds) ? undefined : dueAt;
}
