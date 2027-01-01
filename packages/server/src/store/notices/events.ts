import type { SafeCode } from "../../durable/safe-failure.js";
import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** What can fail, be repaired and fail again. Its ID stays the same whatever version of it is in force. */
export interface FailureSubject {
  readonly kind: "source_failure" | "target_refusal" | "connection" | "workflow";
  readonly id: string;
}

/** Why a run ended, where no code says it. */
export type RunFailureReason = "failed" | "interrupted" | "timeout" | "stopped_unknown";

/**
 * That a run or a subject failed. The kind, the subject and the episode are its key. It names no version of anything
 * and holds nothing of an error but its code, so it can be read whatever is in force by then.
 */
export interface FailureEvent {
  readonly kind: FailureSubject["kind"] | "run";
  /** The ID of the run or of the subject. */
  readonly subject: string;
  /** The digits of a bigint. The first is 1, which is also that of every run, since a run ends once. */
  readonly episode: string;
  readonly reason: SafeCode | RunFailureReason;
  /** Epoch milliseconds of the database's clock. */
  readonly occurredAt: number;
}

/** Idempotent. An episode's row stays when the subject recovers, so that its number is never used again. */
export const failureEventTables = `
CREATE TABLE IF NOT EXISTS quasit_failure_episode (
  kind text NOT NULL CHECK (kind IN ('source_failure', 'target_refusal', 'connection', 'workflow')),
  subject text NOT NULL,
  episode bigint NOT NULL CHECK (episode > 0),
  failing boolean NOT NULL,
  PRIMARY KEY (kind, subject)
);
CREATE TABLE IF NOT EXISTS quasit_failure_event (
  kind text NOT NULL CHECK (kind IN ('run', 'source_failure', 'target_refusal', 'connection', 'workflow')),
  subject text NOT NULL,
  episode bigint NOT NULL CHECK (episode > 0),
  reason text NOT NULL,
  occurred_at double precision NOT NULL,
  PRIMARY KEY (kind, subject, episode)
);
`;

const insertEvent = "INSERT INTO quasit_failure_event (kind, subject, episode, reason, occurred_at)";
const now = "floor(extract(epoch FROM clock_timestamp()) * 1000)";
const columns = `kind, subject, episode, reason, occurred_at AS "occurredAt"`;

const insertRunEvent = `${insertEvent} VALUES ('run', $1, 1, $2, ${now})
ON CONFLICT (kind, subject, episode) DO NOTHING RETURNING ${columns}`;

// One statement, so that neither the episode nor its event is ever there alone. The conflict clause waits for a rival
// that reports the same subject, and then sees what the rival committed.
const beginEpisode = `WITH begun AS (
  INSERT INTO quasit_failure_episode AS state (kind, subject, episode, failing) VALUES ($1, $2, 1, true)
  ON CONFLICT (kind, subject) DO UPDATE SET episode = state.episode + 1, failing = true WHERE NOT state.failing
  RETURNING kind, subject, episode
)
${insertEvent} SELECT kind, subject, episode, $3, ${now} FROM begun RETURNING ${columns}`;

const endEpisode = `UPDATE quasit_failure_episode SET failing = false
WHERE kind = $1 AND subject = $2 AND failing`;

/**
 * Store that a run failed, once for each run. Undefined if that is stored already.
 *
 * As with the other functions here, `session` is in a read committed transaction of the caller, which holds the run or
 * the subject from the look at how it is until the commit.
 */
export async function storeRunFailure(session: Queryable, runId: string, reason: FailureEvent["reason"]) {
  return storedEvent(session, insertRunEvent, [runId, reason]);
}

/** Begin an episode of the subject and store its event. Undefined, and nothing changes, if the subject fails already. */
export async function storeFailure(session: Queryable, { kind, id }: FailureSubject, reason: SafeCode) {
  return storedEvent(session, beginEpisode, [kind, id, reason]);
}

/** End the subject's episode, if it has one. The events stay, so a failure that nobody was told of yet is still told. */
export async function storeRecovery(session: Queryable, { kind, id }: FailureSubject) {
  validText(id);
  await guarded(session.query(endEpisode, [kind, id]));
}

async function storedEvent(session: Queryable, statement: string, values: string[]) {
  validText(...values);
  const { rows } = await guarded(session.query(statement, values));
  return rows[0] as FailureEvent | undefined;
}
