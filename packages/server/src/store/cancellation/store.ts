import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** How a request ended: this request stopped the run, or the run ended some other way and keeps its result. */
export type CancellationResolution = "confirmed" | "lost";

/**
 * That somebody asked for a run to be cancelled. Only a confirmed intent is why a run was cancelled. While it is
 * pending or lost it says nothing about how the run ended, and no intent says that the run's work has stopped.
 */
export interface CancellationIntent {
  readonly runId: string;
  /** Who asked first, as the caller names them. */
  readonly actor: string;
  /** Epoch milliseconds of the database's clock. */
  readonly requestedAt: number;
  /** Null while it is pending. */
  readonly resolution: CancellationResolution | null;
}

export interface CancellationRequest {
  readonly runId: string;
  readonly actor: string;
  /** Whether the caller saw that the run had already ended, however it did. */
  readonly ended: boolean;
}

export interface PendingPage {
  readonly limit: number;
  /** The last intent of the page before. */
  readonly after?: Pick<CancellationIntent, "requestedAt" | "runId">;
}

/** Idempotent. Run IDs are ordered by their bytes, so that the order is the same whatever the database's locale. */
export const cancellationTable = `
CREATE TABLE IF NOT EXISTS quasit_run_cancellation (
  run_id text PRIMARY KEY,
  actor text NOT NULL,
  requested_at double precision NOT NULL,
  resolution text CHECK (resolution IN ('confirmed', 'lost'))
);
CREATE INDEX IF NOT EXISTS quasit_run_cancellation_pending
  ON quasit_run_cancellation (requested_at, run_id COLLATE "C") WHERE resolution IS NULL;
`;

const columns = `run_id AS "runId", actor, requested_at AS "requestedAt", resolution`;

// Waits for a rival's insert of the same run to commit or roll back.
const insertIntent = `INSERT INTO quasit_run_cancellation (run_id, actor, requested_at)
VALUES ($1, $2, floor(extract(epoch FROM clock_timestamp()) * 1000))
ON CONFLICT (run_id) DO NOTHING RETURNING ${columns}`;

const resolveIntent = `UPDATE quasit_run_cancellation SET resolution = $2
WHERE run_id = $1 AND resolution IS NULL RETURNING ${columns}`;

const readIntents = `SELECT ${columns} FROM quasit_run_cancellation WHERE run_id = ANY($1::text[])`;

const readPending = `SELECT ${columns} FROM quasit_run_cancellation
WHERE resolution IS NULL AND (requested_at, run_id COLLATE "C") > ($1::double precision, $2::text)
ORDER BY requested_at, run_id COLLATE "C" LIMIT $3::bigint`;

const fromTheFirst = { requestedAt: -Infinity, runId: "" };

/**
 * Record who asks for the run to be cancelled, unless it has ended, and return the run's intent: that of the first
 * request to be committed, whoever asks later. Undefined if the run had ended and nobody had asked before.
 *
 * As with the other functions here, `session` is in a transaction of the caller, which holds the run from the look at
 * how it ended until the commit. The transaction is read committed: a stricter one can fail after a rival's commit, or
 * miss an intent that is newer than its view and leave it pending.
 */
export async function requestCancellation(session: Queryable, { runId, actor, ended }: CancellationRequest) {
  validText(runId, actor);
  const [inserted] = ended ? [] : await intentsOf(session, insertIntent, [runId, actor]);
  return inserted ?? readIntent(session, runId);
}

/** Record what came of the run's intent, and return the intent. The first resolution stays. Undefined if there is none. */
export async function resolveCancellation(session: Queryable, runId: string, resolution: CancellationResolution) {
  validText(runId);
  const [resolved] = await intentsOf(session, resolveIntent, [runId, resolution]);
  return resolved ?? readIntent(session, runId);
}

/**
 * The pending intents after a place, oldest first. One can be committed later than a newer one and so before a place
 * already passed, so whoever looks for all that are pending starts again from the first.
 */
export async function readPendingCancellations(session: Queryable, { limit, after = fromTheFirst }: PendingPage) {
  validText(after.runId);
  return intentsOf(session, readPending, [after.requestedAt, after.runId, limit]);
}

/** The intents of those of the runs that have one, pending and lost ones too, by run ID, in one statement. */
export async function readCancellations(
  session: Queryable,
  runIds: readonly string[],
): Promise<ReadonlyMap<string, CancellationIntent>> {
  // One by one, since a call takes only so many arguments.
  runIds.forEach(runId => {
    validText(runId);
  });
  if (runIds.length === 0) {
    return new Map();
  }
  const intents = await intentsOf(session, readIntents, [runIds]);
  return new Map(intents.map(intent => [intent.runId, intent]));
}

/** A statement of its own, which in a read committed transaction sees what a rival committed while the last one waited. */
async function readIntent(session: Queryable, runId: string) {
  return (await readCancellations(session, [runId])).get(runId);
}

async function intentsOf(session: Queryable, statement: string, values: unknown[]) {
  const { rows } = await guarded(session.query(statement, values));
  return rows as CancellationIntent[];
}
