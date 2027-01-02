import { codes, QuasitError } from "@quasit/core";

import type { PollOwner } from "../../durable/changes/owner.js";
import type { SafeCode } from "../../durable/safe-failure.js";
import type { Disposition } from "../../triggers/progress/outcome.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import type { SourceKey } from "./encoded.js";

/** A poll as it was reserved, and what came of it. Every count comes as text, as Postgres has a `bigint`. */
export interface Attempt extends SourceKey {
  readonly id: string;
  readonly reservation: string;
  readonly action: string;
  readonly timer: string | null;
  readonly binding: string;
  readonly cursor: string;
  readonly generation: string;
  readonly reservedAt: number;
  readonly isStopped: boolean;
  readonly disposition: Disposition | null;
  readonly reason: SafeCode | null;
  readonly runId: string | null;
}

/** What anybody may be told of a poll, which lets nobody carry it out. */
export interface PollStatus {
  readonly id: string;
  readonly automationId: string;
  readonly disposition: Disposition | "running";
  /** Why it failed or its target was refused. */
  readonly reason?: SafeCode;
  /** The run that it started. */
  readonly runId?: string;
}

/** What an `Attempt` has, of a row that may be joined to others. */
export const attemptColumns = `decision_id AS id, reservation, workflow_id AS "automationId", source_id AS "sourceId",
  action_generation AS action, timer_generation AS timer, binding, cursor_revision AS cursor,
  owner_generation AS generation, reserved_at AS "reservedAt", stop_requested AS "isStopped", disposition, reason,
  run_id AS "runId"`;

const readRow = `SELECT ${attemptColumns} FROM quasit_poll_attempt WHERE decision_id = $1`;

/** Waits for a change or a request to a model that the poll is about to commit, which holds the row. */
const lockRow = `${readRow} FOR NO KEY UPDATE`;

const insertRow = `INSERT INTO quasit_poll_attempt (decision_id, reservation, workflow_id, source_id, target_id, origin,
  activation_id, action_generation, timer_generation, binding, stream, cursor_revision, owner_generation, restore_epoch,
  request_id, reserved_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`;

export async function readAttempt(session: Queryable, decisionId: string) {
  return ((await guarded(session.query(readRow, [decisionId]))).rows as Attempt[])[0];
}

/** The reservation and the end of a poll, whose automation the session has locked. */
export async function lockAttempt(session: Queryable, decisionId: string) {
  return ((await guarded(session.query(lockRow, [decisionId]))).rows as Attempt[])[0];
}

/** The command that asked for a poll, by its receipt. */
export interface PollReceipt {
  readonly restoreEpoch: string;
  readonly requestId: string;
}

/** What a poll is reserved for, beside what its owner has to show. */
export interface Reserved extends SourceKey {
  readonly owner: PollOwner;
  readonly targetId: string;
  readonly activationId: string;
  readonly stream: Uint8Array;
  readonly receipt: PollReceipt | undefined;
  readonly at: number;
}

export async function insertAttempt(session: Queryable, { owner, receipt, ...reserved }: Reserved) {
  const { automationId, sourceId, targetId, activationId, stream, at } = reserved;
  const { id, reservation, origin, action, binding, cursor, generation } = owner;
  const timer = owner.origin === "timer" ? owner.timer : null;
  const asked = [receipt?.restoreEpoch, receipt?.requestId];
  const values = [
    ...[id, reservation, automationId, sourceId, targetId, origin],
    ...[activationId, action, timer, binding, stream, cursor, generation, ...asked, at],
  ];
  await guarded(session.query(insertRow, values));
}

const endRow = `UPDATE quasit_poll_attempt SET disposition = $2, reason = $3, run_id = $4, decided_at = $5
WHERE decision_id = $1 AND disposition IS NULL RETURNING ${attemptColumns}`;

/** What came of a poll that was undecided. */
export interface End {
  readonly disposition: Disposition;
  readonly reason: SafeCode | undefined;
  readonly runId: string | undefined;
  readonly at: number;
}

export async function endAttempt(session: Queryable, decisionId: string, { disposition, reason, runId, at }: End) {
  const { rows } = await guarded(session.query(endRow, [decisionId, disposition, reason, runId, at]));
  const [ended] = rows as Attempt[];
  if (!ended) {
    throw new QuasitError(codes.internal, "A poll that was decided cannot be decided again");
  }
  return ended;
}

export const statusOf = ({ id, automationId, disposition, reason, runId }: Attempt): PollStatus => ({
  ...{ id, automationId, disposition: disposition ?? "running" },
  ...(reason !== null && { reason }),
  ...(runId !== null && { runId }),
});

/** How a poll stands, or nothing if there is none. */
export async function readPoll(db: Queryable, decisionId: string): Promise<PollStatus | undefined> {
  const attempt = await readAttempt(db, decisionId);
  return attempt && statusOf(attempt);
}
