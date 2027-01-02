import type { SafeCode } from "../../durable/safe-failure.js";
import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** What can fail, be repaired and fail again. Its ID stays the same whatever version of it is in force. */
export interface FailureSubject {
  readonly kind: "source_failure" | "target_refusal" | "connection" | "workflow";
  readonly id: string;
}

/** A thing by its ID, and what it was called when it failed or what failed was started. */
export interface Labelled {
  readonly id: string;
  readonly name: string;
}

/** What is kept of a run that failed, so that somebody can be told of it whatever is in force by then. */
export interface RunFacts {
  readonly task: Labelled;
  /** What started the run, if an automation did. */
  readonly automation?: Labelled;
}

/** A subject that fails, with what is kept of it. The name is its own, or that of the automation. */
export type SubjectFailure = Labelled &
  (
    | { readonly kind: "source_failure"; readonly source: Labelled; readonly target: Labelled }
    | { readonly kind: "target_refusal"; readonly target: Labelled }
    | { readonly kind: "connection" | "workflow" }
  );

/** Why a run ended, where no code says it. */
export type RunFailureReason = "failed" | "interrupted" | "timeout" | "stopped_unknown";

export interface FailureKey {
  readonly kind: FailureSubject["kind"] | "run";
  /** The ID of the run or of the subject. */
  readonly subject: string;
  /** The digits of a bigint. The first is 1, which is also that of every run, since a run ends once. */
  readonly episode: string;
}

/**
 * What the kind of a failed automation is stored as. It is also in the ID of the run that tells of the failure, so with
 * another one a failure would be told of twice.
 */
const storedAutomation = "workflow";

/** A kind by the name that it has wherever it is not stored. */
export type ToldKind = Exclude<FailureKey["kind"], typeof storedAutomation> | "automation";

export const storedKind = (told: ToldKind): FailureKey["kind"] => (told === "automation" ? storedAutomation : told);
export const toldKind = (stored: FailureKey["kind"]): ToldKind => (stored === storedAutomation ? "automation" : stored);

/**
 * That a run or a subject failed. The kind, the subject and the episode are its key. It names no version of anything
 * and holds nothing of an error but its code, so it can be read whatever is in force by then. Its row also has what a
 * notice of it says.
 */
export interface FailureEvent extends FailureKey {
  readonly reason: SafeCode | RunFailureReason;
  /** Epoch milliseconds of the database's clock. */
  readonly occurredAt: number;
}

/**
 * Idempotent. An episode's row stays when the subject recovers, so that its number is never used again.
 *
 * Beside its key and its reason, an event has what a notice of it says, as it was called then. The task that failed is
 * the root of a run, the source that was polled or the target that was refused. Of a source that fails, `task` names
 * the target all the same. A name is that of a connection or of an automation, whose ID only a run does not have as its
 * subject.
 */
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
  failed_task_id text,
  task text,
  source text,
  workflow_id text,
  name text,
  PRIMARY KEY (kind, subject, episode),
  CONSTRAINT quasit_failure_event_has_facts CHECK (CASE kind
    WHEN 'run' THEN num_nulls(failed_task_id, task) = 0 AND source IS NULL AND (workflow_id IS NULL) = (name IS NULL)
    WHEN 'source_failure' THEN num_nulls(failed_task_id, task, source, name) = 0 AND workflow_id IS NULL
    WHEN 'target_refusal' THEN num_nulls(failed_task_id, task, name) = 0 AND num_nonnulls(source, workflow_id) = 0
    ELSE name IS NOT NULL AND num_nonnulls(failed_task_id, task, source, workflow_id) = 0
  END)
);
CREATE INDEX IF NOT EXISTS quasit_failure_event_order
  ON quasit_failure_event (occurred_at, kind COLLATE "C", subject COLLATE "C", episode);
`;

const insertEvent = `INSERT INTO quasit_failure_event
  (kind, subject, episode, reason, occurred_at, failed_task_id, task, source, workflow_id, name)`;
const now = "floor(extract(epoch FROM clock_timestamp()) * 1000)";
const columns = `kind, subject, episode, reason, occurred_at AS "occurredAt"`;

const insertRunEvent = `${insertEvent} VALUES ('run', $1, 1, $2, ${now}, $3, $4, NULL, $5, $6)
ON CONFLICT (kind, subject, episode) DO NOTHING RETURNING ${columns}`;

// One statement, so that neither the episode nor its event is ever there alone. The conflict clause waits for a rival
// that reports the same subject, and then sees what the rival committed.
const beginEpisode = `WITH begun AS (
  INSERT INTO quasit_failure_episode AS state (kind, subject, episode, failing) VALUES ($1, $2, 1, true)
  ON CONFLICT (kind, subject) DO UPDATE SET episode = state.episode + 1, failing = true WHERE NOT state.failing
  RETURNING kind, subject, episode
)
${insertEvent} SELECT kind, subject, episode, $3, ${now}, $4, $5, $6, NULL, $7 FROM begun RETURNING ${columns}`;

const endEpisode = `UPDATE quasit_failure_episode SET failing = false
WHERE kind = $1 AND subject = $2 AND failing`;

/**
 * That of a task with its set. The name of a connection has no bound of its own, and none may keep the end of a run
 * from being stored.
 */
const maxLabel = 401;

/** Postgres refuses a NUL and half of a surrogate pair, so neither is kept and the name is cut at a whole character. */
const label = (name: string) => Array.from(name.toWellFormed().replaceAll("\0", "")).slice(0, maxLabel).join("");

/** The ID of the task that failed, and the names of the target, the source and the automation or connection. */
function factsOf(failure: SubjectFailure): readonly (string | null)[] {
  switch (failure.kind) {
    case "source_failure":
      return [failure.source.id, label(failure.target.name), label(failure.source.name), label(failure.name)];
    case "target_refusal":
      return [failure.target.id, label(failure.target.name), null, label(failure.name)];
    default:
      return [null, null, null, label(failure.name)];
  }
}

/**
 * Store that a run failed, once for each run. Undefined if that is stored already, with the facts that it had then.
 *
 * As with the other functions here, `session` is in a read committed transaction of the caller, which holds the run or
 * the subject from the look at how it is until the commit.
 */
export async function storeRunFailure(
  session: Queryable,
  runId: string,
  reason: FailureEvent["reason"],
  { task, automation }: RunFacts,
) {
  const startedBy = automation ? [automation.id, label(automation.name)] : [null, null];
  return storedEvent(session, insertRunEvent, [runId, reason, task.id, label(task.name), ...startedBy]);
}

/** Begin an episode of the subject and store its event. Undefined, and nothing changes, if the subject fails already. */
export async function storeFailure(session: Queryable, failure: SubjectFailure, reason: SafeCode) {
  return storedEvent(session, beginEpisode, [failure.kind, failure.id, reason, ...factsOf(failure)]);
}

/** End the subject's episode, if it has one. The events stay, so a failure that nobody was told of yet is still told. */
export async function storeRecovery(session: Queryable, { kind, id }: FailureSubject) {
  validText(id);
  await guarded(session.query(endEpisode, [kind, id]));
}

async function storedEvent(session: Queryable, statement: string, values: (string | null)[]) {
  validText(...values.filter(value => value !== null));
  const { rows } = await guarded(session.query(statement, values));
  return rows[0] as FailureEvent | undefined;
}
