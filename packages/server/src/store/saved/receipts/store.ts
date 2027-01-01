import { timingSafeEqual } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import { nowMs } from "../../database-clock.js";
import { guarded, validText } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

import { keyedDigest } from "./keyed-digest.js";
import { isAuthentic, parseRequestId, requirePrincipal, type WindowParts } from "./request-id.js";

/** A command as it was sent, from a principal that the caller has authorized. */
export interface Command {
  /** The workspace's current one, not what the request ID says. */
  readonly restoreEpoch: string;
  readonly requestId: string;
  readonly principal: string;
  readonly operation: string;
  /** Exactly as sent, so a retry is compared with what the command first expected and not with what is there now. */
  readonly preconditions: Uint8Array;
  readonly intent: Uint8Array;
}

/** What a command without a receipt is refused with, or what its receipt says. None of these may be executed. */
export type SettledCommand =
  | { readonly status: "pending" }
  | { readonly status: "finished"; readonly result: Uint8Array }
  /** The ID was used by another principal, or for another operation, preconditions or intent. */
  | { readonly status: "conflict" }
  /** The window has closed. The command may have been executed, if its receipt is gone. */
  | { readonly status: "expired" }
  /** The ID is malformed, or its window was not issued to this principal in this restore epoch. */
  | { readonly status: "invalid" };

export type SentCommand = Pick<Command, "restoreEpoch" | "requestId" | "principal">;

export type FoundCommand =
  | { readonly status: "pending"; readonly operation: string }
  | { readonly status: "finished"; readonly operation: string; readonly result: Uint8Array }
  | { readonly status: "expired" | "invalid" }
  | { readonly status: "unseen" };

interface ReceiptRow {
  /** Null without a receipt, as the operation is. */
  readonly binding: Buffer | null;
  readonly operation: string | null;
  readonly result: Buffer | null;
  readonly isOpen: boolean;
}

/** One row whatever is stored, in one statement, so that it never sees a receipt gone and the floor not yet raised. */
const selectReceipt = `SELECT receipt.binding, receipt.operation, receipt.result,
  $3::bigint > extract(epoch FROM clock_timestamp()) * 1000
    AND $3::bigint > coalesce(floor.retired_through, 0) AS "isOpen"
FROM (SELECT 1) AS always
LEFT JOIN quasit_command_receipt AS receipt ON receipt.restore_epoch = $1::bigint AND receipt.request_id = $2
LEFT JOIN quasit_command_receipt_floor AS floor ON floor.restore_epoch = $1::bigint`;

const insertPending = `INSERT INTO quasit_command_receipt (restore_epoch, request_id, expires_at, operation, binding)
VALUES ($1, $2, $3, $4, $5)`;

const finishPending = `UPDATE quasit_command_receipt SET result = $3
WHERE restore_epoch = $1 AND request_id = $2 AND result IS NULL`;

/** Whoever sends a command waits while these are removed. */
const mostAtOnce = 5_000;

/**
 * The floor rises only to the last window whose receipt goes, since it never falls: raised to the time, it would close
 * the windows of everybody if the clock was ahead and is put right.
 */
const retireFinished = `WITH retired AS (
  DELETE FROM quasit_command_receipt WHERE (restore_epoch, request_id) IN (
    SELECT restore_epoch, request_id FROM quasit_command_receipt
    WHERE restore_epoch = $1 AND expires_at <= least($2::bigint, (SELECT ${nowMs})) AND result IS NOT NULL
    ORDER BY expires_at LIMIT ${String(mostAtOnce)})
  RETURNING expires_at
), raised AS (
  INSERT INTO quasit_command_receipt_floor AS floor (restore_epoch, retired_through)
  SELECT $1, max(expires_at) FROM retired HAVING count(*) > 0
  ON CONFLICT (restore_epoch) DO UPDATE SET retired_through = greatest(floor.retired_through, excluded.retired_through)
)
SELECT count(*)::int AS gone FROM retired`;

const deleteEarlier = `DELETE FROM quasit_command_receipt WHERE (restore_epoch, request_id) IN (
  SELECT restore_epoch, request_id FROM quasit_command_receipt WHERE restore_epoch < $1
  LIMIT ${String(mostAtOnce)})`;

/** The request ID is among the fields, so two receipts do not show that their commands were the same. */
function bindingOf(key: Uint8Array, { requestId, principal, operation, preconditions, intent }: Command) {
  requirePrincipal(principal);
  validText(operation);
  if (!operation) {
    throw new QuasitError(codes.invalid, "A command needs an operation");
  }
  return keyedDigest(key, ["quasit command binding 1", requestId, principal, operation, preconditions, intent]);
}

async function readReceipt(db: Queryable, { restoreEpoch, requestId }: SentCommand, { expiresAt }: WindowParts) {
  const { rows } = await guarded(db.query(selectReceipt, [restoreEpoch, requestId, expiresAt]));
  return rows[0] as ReceiptRow;
}

const recorded = ({ result }: ReceiptRow) =>
  result ? ({ status: "finished", result } as const) : ({ status: "pending" } as const);

const unrecorded = ({ isOpen }: ReceiptRow) => ({ status: isOpen ? "unseen" : "expired" }) as const;

const isIssued = (key: Uint8Array, { restoreEpoch, principal }: SentCommand, parts: WindowParts) =>
  parts.restoreEpoch === restoreEpoch && isAuthentic(key, principal, parts);

/**
 * What is already decided about a command, or `unseen` if nothing is and it could still be started. Only reads, so it
 * needs no lock, but `unseen` is certain only under the lock that `startCommand` needs. A receipt answers whatever the
 * time is; the window counts only without one. It is judged when the statement reads the clock, so a command that
 * `startCommand` starts just before its window closes can be executed and finished after that.
 */
export async function findCommand(
  db: Queryable,
  key: Uint8Array,
  command: Command,
): Promise<SettledCommand | { readonly status: "unseen" }> {
  const binding = bindingOf(key, command);
  const parts = parseRequestId(command.requestId);
  if (!parts) {
    return { status: "invalid" };
  }
  const row = await readReceipt(db, command, parts);
  if (row.binding) {
    return timingSafeEqual(row.binding, binding) ? recorded(row) : { status: "conflict" };
  }
  return isIssued(key, command, parts) ? unrecorded(row) : { status: "invalid" };
}

/**
 * What became of a command, for somebody who has its ID and no longer the command. Only reads, as `findCommand` does.
 * Whom the window was issued to is asked first, so the ID of somebody else does not tell whether it was used.
 * Neither `unseen` nor `expired` is final, since a transaction that has started the command may still commit. Nor does
 * `unseen` promise an outcome: a command that was refused or met a conflict leaves no receipt. Only the identical command
 * may be sent again under the same ID.
 */
export async function lookUpCommand(db: Queryable, key: Uint8Array, sent: SentCommand): Promise<FoundCommand> {
  requirePrincipal(sent.principal);
  const parts = parseRequestId(sent.requestId);
  if (!parts || !isIssued(key, sent, parts)) {
    return { status: "invalid" };
  }
  const row = await readReceipt(db, sent, parts);
  return row.operation === null ? unrecorded(row) : { ...recorded(row), operation: row.operation };
}

/**
 * Record a command as pending. Only `started` lets the caller execute it, and only once this transaction commits if the
 * execution is outside it. `session` is one connection inside a read committed transaction of the caller that holds the
 * lock of the row of `quasit_workspace`, here and in the functions below.
 */
export async function startCommand(
  session: Queryable,
  key: Uint8Array,
  command: Command,
): Promise<SettledCommand | { readonly status: "started" }> {
  const found = await findCommand(session, key, command);
  if (found.status !== "unseen") {
    return found;
  }
  const { restoreEpoch, requestId, operation } = command;
  const expiresAt = parseRequestId(requestId)?.expiresAt;
  const receipt = [restoreEpoch, requestId, expiresAt, operation, bindingOf(key, command)];
  await guarded(session.query(insertPending, receipt));
  return { status: "started" };
}

/**
 * Give a pending command its result, in the transaction that writes what the command changed. Every retry gets these
 * bytes, so they must be safe to store and to send. Rejects if the command is not pending, and the caller rolls back.
 */
export async function finishCommand(
  session: Queryable,
  { restoreEpoch, requestId }: Pick<Command, "restoreEpoch" | "requestId">,
  result: Uint8Array,
) {
  const { rowCount } = await guarded(session.query(finishPending, [restoreEpoch, requestId, result]));
  if (rowCount !== 1) {
    throw new QuasitError(codes.invalid, "The command is not pending");
  }
}

/**
 * Remove finished receipts of an epoch whose windows closed at or before `through`, in epoch milliseconds, the oldest
 * first, and refuse those commands from then on, whatever the clock says. A command without a receipt is refused by the
 * clock alone if its window closed after all of theirs. A pending one keeps its receipt. Answers how many went, which is
 * not all at once: call it again until none does. One that is still there answers as before.
 */
export async function retireReceipts(session: Queryable, restoreEpoch: string, through: number): Promise<number> {
  if (!Number.isSafeInteger(through)) {
    throw new QuasitError(codes.invalid, "Receipts are retired through a whole millisecond");
  }
  const { rows } = await guarded(session.query(retireFinished, [restoreEpoch, through]));
  return (rows as { readonly gone: number }[])[0]?.gone ?? 0;
}

/**
 * Remove receipts of the epochs before that of the workspace, pending ones too, as many at once as above. Commands are
 * only ever looked up in the epoch of the workspace, which never goes back, and an ID of another one is `invalid`.
 */
export async function removeEarlierReceipts(session: Queryable, restoreEpoch: string): Promise<number> {
  return (await guarded(session.query(deleteEarlier, [restoreEpoch]))).rowCount ?? 0;
}
