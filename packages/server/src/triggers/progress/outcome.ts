import type { Json } from "@quasit/core";

import type { SafeCode } from "../../durable/safe-failure.js";

export type Disposition =
  "failed" | "interrupted" | "cancelled" | "superseded" | "busy" | "empty" | "refused" | "admitted";

export type PollResult =
  /** A deadline that may still be overtaken, or a return whose checks are unresolved. */
  | { readonly kind: "provisional" }
  /** The source's end cannot be known, as when a mandatory close failed. */
  | { readonly kind: "unknown"; readonly excluded: boolean; readonly reconciled: boolean }
  /** A checked failure, an invalid output or a timeout included. */
  | { readonly kind: "failed"; readonly error: SafeCode }
  | { readonly kind: "returned"; readonly items: readonly Json[]; readonly cursor?: Json };

/** Whether the target can take a batch now. A closed gate is temporary and is waited for until `waitUntil`. */
export type Availability =
  | { readonly kind: "open" | "busy" }
  | { readonly kind: "closed"; readonly waitUntil: number }
  | { readonly kind: "refused"; readonly error: SafeCode };

export interface PollFacts {
  /** The outcome already committed for this poll, which nothing that comes later revises. */
  readonly committed?: Disposition;
  /** What won the poll's guard before its result did. A stop that was only requested has not won. */
  readonly winner?: "stop" | "replacement";
  readonly result: PollResult;
  /** Whether every operation and cleanup of the source has physically ended. */
  readonly settled: boolean;
  readonly availability: Availability;
  /** The database's time in milliseconds since the Unix epoch, as `waitUntil` is. */
  readonly now: number;
}

export type EpisodeTransition =
  { readonly kind: "preserve" | "clear" } | { readonly kind: "enter"; readonly error: SafeCode };

export interface PollDecision {
  readonly disposition: Disposition | "pending";
  /**
   * What becomes of the saved cursor. Whoever saves a replaced one raises the progress revision in the same
   * transaction, or a choice made about the earlier cursor could still pass.
   */
  readonly cursor: { readonly kind: "preserve" } | { readonly kind: "replace"; readonly cursor: Json };
  readonly pollTime: { readonly kind: "preserve" } | { readonly kind: "record"; readonly at: number };
  readonly target: "none" | "start";
  readonly sourceFailure: EpisodeTransition;
  readonly targetRefusal: EpisodeTransition;
  /**
   * Whether the poll still keeps another from starting. A pending poll always does. Any other does until nothing of
   * it can act any more: everything has settled, or its outcome is unknown and it was proven excluded and reconciled,
   * since a lost source never settles.
   */
  readonly occupancy: "hold" | "release";
}

type Returned = PollResult & { kind: "returned" };

const preserve = { kind: "preserve" } as const;

/** Close the poll, or leave it pending, without a trace in the trigger's progress and health. */
function untouched(disposition: PollDecision["disposition"], occupancy: PollDecision["occupancy"]): PollDecision {
  return {
    disposition,
    cursor: preserve,
    pollTime: preserve,
    target: "none",
    sourceFailure: preserve,
    targetRefusal: preserve,
    occupancy,
  };
}

const pending = untouched("pending", "hold");

function decideReturned({ items, cursor }: Returned, { availability, now }: PollFacts): PollDecision {
  if (availability.kind === "closed") {
    return now < availability.waitUntil ? pending : untouched("superseded", "release");
  }
  if (availability.kind === "busy") {
    return untouched("busy", "release");
  }
  const polled = {
    ...untouched("empty", "release"),
    pollTime: { kind: "record", at: now },
    sourceFailure: { kind: "clear" },
  } as const;
  if (items.length > 0 && availability.kind === "refused") {
    return { ...polled, disposition: "refused", targetRefusal: { kind: "enter", error: availability.error } };
  }
  const advanced = { ...polled, cursor: cursor === undefined ? preserve : ({ kind: "replace", cursor } as const) };
  if (items.length === 0) {
    return advanced;
  }
  return { ...advanced, disposition: "admitted", target: "start", targetRefusal: { kind: "clear" } };
}

function decideGuarded(facts: PollFacts): PollDecision {
  const { winner, result, settled, now } = facts;
  if (winner) {
    return settled ? untouched(winner === "stop" ? "cancelled" : "superseded", "release") : pending;
  }
  if (result.kind === "failed") {
    // The failure is known before the cleanup ends, but the source still runs until then.
    return {
      ...untouched("failed", settled ? "release" : "hold"),
      pollTime: { kind: "record", at: now },
      sourceFailure: { kind: "enter", error: result.error },
    };
  }
  return result.kind === "returned" && settled ? decideReturned(result, facts) : pending;
}

function isLost(result: PollResult) {
  return result.kind === "unknown" && result.excluded && result.reconciled;
}

/** Decide what one poll came to from what is known of it now. A pending poll is asked about again with later facts. */
export function decidePoll(facts: PollFacts): PollDecision {
  const { committed, result, settled } = facts;
  const occupancy = settled || isLost(result) ? "release" : "hold";
  if (committed) {
    return untouched(committed, occupancy);
  }
  // Before the guard's winner, because a stop does not make an unknown outcome known.
  if (result.kind === "unknown") {
    return isLost(result) ? untouched("interrupted", occupancy) : pending;
  }
  return decideGuarded(facts);
}
