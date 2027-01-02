import { codes, QuasitError } from "@quasit/core";

import type { SafeCode } from "../../durable/safe-failure.js";
import type { OccurrenceBounds } from "../../triggers/occurrences.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { type ScheduledSlot, scheduledRunId, type SlotDecision } from "./slot.js";

interface DecisionRow extends Pick<SlotDecision, "automationId" | "at" | "disposition"> {
  /** As text, as Postgres has a `bigint`. */
  readonly timer: string;
  readonly reason: SafeCode | null;
}

/** A start tells of a slot that was admitted, also once a later decision has replaced its own. */
const readRecorded = `SELECT workflow_id AS "automationId", timer_generation AS timer, last_slot::float8 AS at, disposition,
  reason FROM quasit_schedule_decision WHERE workflow_id = $1 AND last_slot = $2
UNION ALL
SELECT workflow_id, timer_generation, slot::float8, 'admitted', NULL FROM quasit_schedule_start
WHERE workflow_id = $1 AND slot = $2 LIMIT 1`;

function decisionOf({ automationId, at, disposition, timer, reason }: DecisionRow): SlotDecision {
  const slot = { automationId, timerGeneration: BigInt(timer), at };
  return {
    ...{ ...slot, disposition },
    ...(reason !== null && { reason }),
    ...(disposition === "admitted" && { runId: scheduledRunId(slot) }),
  };
}

/** What was decided of the slot, by whichever timer, as far as it is still on record. */
export async function recordedDecision(session: Queryable, { automationId, at }: ScheduledSlot) {
  const [row] = (await guarded(session.query(readRecorded, [automationId, at]))).rows as DecisionRow[];
  return row && decisionOf(row);
}

/** A row for each ID, also of an automation that was never live, whose timer may fire from any time on. */
const readRows = `SELECT asked.id AS "automationId", guard.timer_generation AS timer, guard.action_generation AS action,
  extract(epoch FROM clock_timestamp())::float8 * 1000 AS now,
  coalesce(guard.effective_at, '-infinity') AS "effectiveAt", guard.discarded_through::float8 AS "discardedThrough",
  (SELECT max(last_slot)::float8 FROM quasit_schedule_decision WHERE workflow_id = asked.id) AS "lastDecidedAt"
FROM unnest($1::text[]) AS asked (id) LEFT JOIN quasit_workflow_guard AS guard ON guard.workflow_id = asked.id`;

interface BoundsRow extends Pick<OccurrenceBounds, "now" | "effectiveAt"> {
  readonly automationId: string;
  readonly timer: string | null;
  readonly action: string | null;
  readonly lastDecidedAt: number | null;
  readonly discardedThrough: number | null;
}

/** The timer that an automation has now, and what its next slot depends on beside its schedule. */
export interface StoredTimer {
  readonly automationId: string;
  /** Nothing if the automation was never live. */
  readonly generation: bigint | undefined;
  /** How often what it does has changed, which a poll is asked for by. Nothing if it has no timer either. */
  readonly action: bigint | undefined;
  readonly bounds: OccurrenceBounds;
}

/** The timers of these automations, by the database's clock. */
export async function readTimers(db: Queryable, automationIds: readonly string[]): Promise<readonly StoredTimer[]> {
  const { rows } = await guarded(db.query(readRows, [automationIds]));
  return (rows as BoundsRow[]).map(
    ({ automationId, timer, action, lastDecidedAt, discardedThrough, now, effectiveAt }) => ({
      automationId,
      generation: timer === null ? undefined : BigInt(timer),
      action: action === null ? undefined : BigInt(action),
      bounds: {
        ...{ now, effectiveAt },
        lastDecidedAt: lastDecidedAt ?? undefined,
        discardedThrough: discardedThrough ?? undefined,
      },
    }),
  );
}

/** What the next slot of the automation depends on beside its schedule, by the database's clock. */
export async function readBounds(db: Queryable, automationId: string): Promise<OccurrenceBounds> {
  const [{ bounds }] = (await readTimers(db, [automationId])) as readonly [StoredTimer];
  return bounds;
}

const readLast = `SELECT last.* FROM unnest($1::text[]) AS asked (id) CROSS JOIN LATERAL (
  SELECT workflow_id AS "automationId", timer_generation AS timer, last_slot::float8 AS at, disposition, reason,
    decided_at AS "decidedAt" FROM quasit_schedule_decision WHERE workflow_id = asked.id ORDER BY last_slot DESC LIMIT 1
) AS last`;

/** A decision, and when it was made. */
export interface LastDecision extends SlotDecision {
  readonly decidedAt: number;
}

/** The latest slot of each of these automations that any of its timers decided. Nothing of one that has none. */
export async function lastDecisions(
  db: Queryable,
  automationIds: readonly string[],
): Promise<ReadonlyMap<string, LastDecision>> {
  const { rows } = await guarded(db.query(readLast, [automationIds]));
  return new Map(
    (rows as (DecisionRow & Pick<LastDecision, "decidedAt">)[]).map(row => [
      row.automationId,
      { ...decisionOf(row), decidedAt: row.decidedAt },
    ]),
  );
}

const writeRow = `INSERT INTO quasit_schedule_decision AS decided
  (workflow_id, timer_generation, last_slot, action_generation, decided_at, disposition, reason)
VALUES ($1, $2, $3, $4, $5, $6, $7)
ON CONFLICT (workflow_id, timer_generation) DO UPDATE SET last_slot = excluded.last_slot,
  action_generation = excluded.action_generation, decided_at = excluded.decided_at,
  disposition = excluded.disposition, reason = excluded.reason
WHERE decided.last_slot < excluded.last_slot`;

/**
 * Store the decision over that of an earlier slot. `action` is the count of what the automation did when it was made.
 */
export async function writeDecision(
  session: Queryable,
  { automationId, timerGeneration, at, disposition, reason }: SlotDecision,
  { action, decidedAt }: { readonly action: string; readonly decidedAt: number },
) {
  const values = [automationId, String(timerGeneration), at, action, decidedAt, disposition, reason];
  const { rowCount } = await guarded(session.query(writeRow, values));
  if (!rowCount) {
    throw new QuasitError(codes.internal, "A slot before the last decided one cannot be decided");
  }
}

const insertRow =
  "INSERT INTO quasit_schedule_start (run_id, workflow_id, timer_generation, slot) VALUES ($1, $2, $3, $4)";

/** Keep which slot the run is for. */
export async function insertStart(
  session: Queryable,
  { automationId, timerGeneration, at }: ScheduledSlot,
  runId: string,
) {
  await guarded(session.query(insertRow, [runId, automationId, String(timerGeneration), at]));
}
