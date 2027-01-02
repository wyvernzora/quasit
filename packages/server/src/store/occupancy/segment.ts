import { codes, QuasitError } from "@quasit/core";

import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** A run by its ID, or a poll by the ID reserved for its decision. */
export interface Execution {
  readonly kind: "run" | "poll";
  readonly id: string;
}

/** An execution as its caller believes to own it. */
export interface OwnedExecution extends Execution {
  /** How often the run had returned to the queue. A poll has only generation 0. */
  readonly generation: number;
}

/**
 * `poll` lasts from the reservation until the poll hands off to its run or is closed. The caller does either only once
 * the source's execution has ended, which nothing here checks. `queued` lasts until the run is entered by the executor
 * that owns it, a delay included, and `running` through ordinary cleanup, unless the run returns to the queue. A run is
 * `draining` when it was cancelled and physical work of it remains.
 */
export type Phase = "poll" | "queued" | "running" | "draining";

/** From `startAt` up to but not including `endAt`, in milliseconds since the Unix epoch. An open one has no end. */
export interface Segment extends OwnedExecution {
  readonly automationId: string;
  readonly phase: Phase;
  readonly startAt: number;
  readonly endAt: number | null;
}

export function refused(message: string) {
  return new QuasitError(codes.invalid, message);
}

export function validInstants(...instants: number[]) {
  if (!instants.every(Number.isFinite)) {
    throw refused("Occupancy instant is not a finite number");
  }
}

export function validGenerations(...generations: number[]) {
  if (!generations.every(generation => Number.isSafeInteger(generation) && generation >= 0)) {
    throw refused("Occupancy generation is not one that the transition can have");
  }
}

export async function firstSegment(db: Queryable, statement: string, values: unknown[]) {
  const { rows } = await guarded(db.query(statement, values));
  return rows[0] as Segment | undefined;
}
