import { timingSafeEqual } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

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

interface ReceiptRow {
  /** Null without a receipt. */
  readonly binding: Buffer | null;
  readonly result: Buffer | null;
  readonly isOpen: boolean;
}

/** One row whatever is stored, in one statement, so that it never sees a receipt gone and the floor not yet raised. */
const readReceipt = `SELECT receipt.binding, receipt.result,
  $3::bigint > extract(epoch FROM clock_timestamp()) * 1000
    AND $3::bigint > coalesce(floor.retired_through, 0) AS "isOpen"
FROM (SELECT 1) AS always
LEFT JOIN quasit_command_receipt AS receipt ON receipt.restore_epoch = $1::bigint AND receipt.request_id = $2
LEFT JOIN quasit_command_receipt_floor AS floor ON floor.restore_epoch = $1::bigint`;

const insertPending = `INSERT INTO quasit_command_receipt (restore_epoch, request_id, expires_at, operation, binding)
VALUES ($1, $2, $3, $4, $5)`;

const finishPending = `UPDATE quasit_command_receipt SET result = $3
WHERE restore_epoch = $1 AND request_id = $2 AND result IS NULL`;

/**
 * Raises the floor no further than the database's clock, so that no window is refused before the clock reached its end.
 * A floor that is there already stays, also when it is ahead of a clock that was set back.
 */
const raiseFloor = `INSERT INTO quasit_command_receipt_floor AS floor (restore_epoch, retired_through)
VALUES ($1, least($2::bigint, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint))
ON CONFLICT (restore_epoch) DO UPDATE SET retired_through = greatest(floor.retired_through, excluded.retired_through)`;

const deleteFinished = `DELETE FROM quasit_command_receipt AS receipt USING quasit_command_receipt_floor AS floor
WHERE receipt.restore_epoch = $1 AND floor.restore_epoch = receipt.restore_epoch
  AND receipt.expires_at <= floor.retired_through AND receipt.result IS NOT NULL`;

/** The request ID is among the fields, so two receipts do not show that their commands were the same. */
function bindingOf(key: Uint8Array, { requestId, principal, operation, preconditions, intent }: Command) {
  requirePrincipal(principal);
  validText(operation);
  if (!operation) {
    throw new QuasitError(codes.invalid, "A command needs an operation");
  }
  return keyedDigest(key, ["quasit command binding 1", requestId, principal, operation, preconditions, intent]);
}

function recorded({ result }: ReceiptRow): SettledCommand {
  return result ? { status: "finished", result } : { status: "pending" };
}

function refusalOf(key: Uint8Array, command: Command, parts: WindowParts, isOpen: boolean) {
  if (parts.restoreEpoch !== command.restoreEpoch || !isAuthentic(key, command.principal, parts)) {
    return "invalid";
  }
  return isOpen ? undefined : "expired";
}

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
  const { rows } = await guarded(db.query(readReceipt, [command.restoreEpoch, command.requestId, parts.expiresAt]));
  const row = rows[0] as ReceiptRow;
  if (row.binding) {
    return timingSafeEqual(row.binding, binding) ? recorded(row) : { status: "conflict" };
  }
  return { status: refusalOf(key, command, parts, row.isOpen) ?? "unseen" };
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
 * Remove the finished receipts of an epoch whose windows closed at or before `through`, in epoch milliseconds, and
 * refuse those commands from then on. A pending one keeps its receipt.
 */
export async function retireReceipts(session: Queryable, restoreEpoch: string, through: number) {
  if (!Number.isSafeInteger(through)) {
    throw new QuasitError(codes.invalid, "Receipts are retired through a whole millisecond");
  }
  await guarded(session.query(raiseFloor, [restoreEpoch, through]));
  await guarded(session.query(deleteFinished, [restoreEpoch]));
}
