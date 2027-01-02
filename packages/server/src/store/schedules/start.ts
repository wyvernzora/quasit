import { codes, QuasitError } from "@quasit/core";

import type { SkipSource } from "../../durable/history/summary/facts.js";
import { isTimely } from "../../triggers/occurrences.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { validInstant } from "./slot.js";

/** What a scheduled run is told when it is first taken up. One that is skipped ends without doing anything. */
export type FirstEntry =
  { readonly disposition: "run" } | { readonly disposition: "skip"; readonly reason: "early" | "late" };

interface Start {
  readonly disposition: FirstEntry["disposition"] | null;
  readonly reason: "early" | "late" | null;
}

/** A scheduled run as its sealed argument has it, and when it was first claimed. */
export interface FirstClaim {
  readonly runId: string;
  readonly automationId: string;
  /** Its slot. */
  readonly at: number;
  readonly firstClaimAt: number;
}

const readRow = `SELECT disposition, reason FROM quasit_schedule_start
WHERE run_id = $1 AND workflow_id = $2 AND slot = $3`;

const claimRow = `UPDATE quasit_schedule_start SET first_claim_at = $2, disposition = $3, reason = $4
WHERE run_id = $1 AND disposition IS NULL`;

const entryOf = (reason: Start["reason"]): FirstEntry =>
  reason === null ? { disposition: "run" } : { disposition: "skip", reason };

/**
 * Decide whether a run that a schedule started is still in time, by its slot and when it was first claimed. It is
 * stored once, and whoever asks again is answered the same, whatever claim is given then.
 *
 * The caller has locked the automation, without which two claims could each be told something else. It has proven that
 * it has the run, and that `firstClaimAt` is of the first claim and not of the latest. In the same transaction it
 * enters the run in the occupancy of its automation, also one that is skipped, which then occupies the automation until
 * it has ended and settled. It asks before anything of the run is discovered or done: a run with either, for which
 * nothing was decided, is corrupt. Only scheduled runs are asked about. Of any other it rejects, and of one that was
 * recorded for another automation or slot.
 */
export async function decideFirstEntry(
  session: Queryable,
  { runId, automationId, at, firstClaimAt }: FirstClaim,
): Promise<FirstEntry> {
  validInstant(firstClaimAt);
  const [start] = (await guarded(session.query(readRow, [runId, automationId, at]))).rows as Start[];
  if (!start) {
    throw new QuasitError(codes.internal, "The slot of a scheduled run is not recorded");
  }
  const { disposition, reason } = start;
  if (disposition !== null) {
    return entryOf(reason);
  }
  const entry = entryOf(isTimely(at, firstClaimAt) ? null : firstClaimAt > at ? "late" : "early");
  const values = [runId, firstClaimAt, entry.disposition, entry.disposition === "skip" ? entry.reason : null];
  await guarded(session.query(claimRow, values));
  return entry;
}

const readSkips = `SELECT run_id AS "runId", reason FROM quasit_schedule_start
WHERE run_id = ANY($1::text[]) AND disposition = 'skip'`;

/** Why scheduled runs were skipped. */
export const scheduleSkips = (db: Queryable): SkipSource => ({
  async readMany(runIds) {
    const { rows } = await guarded(db.query(readSkips, [runIds]));
    return new Map((rows as { runId: string; reason: string }[]).map(({ runId, reason }) => [runId, reason]));
  },
});
