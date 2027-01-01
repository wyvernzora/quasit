import { codes, QuasitError } from "@quasit/core";

import type { SkipSource } from "../../durable/history/summary/facts.js";
import { isTimely } from "../../triggers/occurrences.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";
import { lockGuard } from "../saved/operations/guard.js";

import { validInstant } from "./slot.js";

/** What a scheduled run is told when it is first taken up. One that is skipped ends without doing anything. */
export type FirstEntry =
  { readonly disposition: "run" } | { readonly disposition: "skip"; readonly reason: "early" | "late" };

interface Start {
  readonly workflowId: string;
  readonly at: number;
  readonly disposition: FirstEntry["disposition"] | null;
  readonly reason: "early" | "late" | null;
}

const readRow = `SELECT workflow_id AS "workflowId", slot::float8 AS at, disposition, reason
FROM quasit_schedule_start WHERE run_id = $1`;

async function readStart(session: Queryable, runId: string) {
  const [start] = (await guarded(session.query(readRow, [runId]))).rows as Start[];
  if (!start) {
    throw new QuasitError(codes.internal, "No slot is recorded of a scheduled run");
  }
  return start;
}

const claimRow = `UPDATE quasit_schedule_start SET first_claim_at = $2, disposition = $3, reason = $4
WHERE run_id = $1 AND disposition IS NULL`;

const entryOf = (reason: Start["reason"]): FirstEntry =>
  reason === null ? { disposition: "run" } : { disposition: "skip", reason };

/**
 * Decide whether a run that a schedule started is still in time, by its slot and when it was first claimed. It is
 * stored once, and whoever asks again is answered the same, whatever claim is given then.
 *
 * The caller has proven that it has the run, and that `firstClaimAt` is of the first claim and not of the latest. In the
 * same transaction it enters the run in the occupancy of its workflow, also one that is skipped, which then occupies the
 * workflow until it has ended and settled. It asks before anything of the run is discovered or done: a run with either,
 * for which nothing was decided, is corrupt. Only scheduled runs are asked about. Of any other it rejects.
 */
export async function decideFirstEntry(
  session: Queryable,
  { runId, firstClaimAt }: { readonly runId: string; readonly firstClaimAt: number },
): Promise<FirstEntry> {
  validInstant(firstClaimAt);
  // Its workflow never changes, so it can be read before the lock.
  await lockGuard(session, (await readStart(session, runId)).workflowId);
  const { at, disposition, reason } = await readStart(session, runId);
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
