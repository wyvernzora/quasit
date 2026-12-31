import type { Client } from "pg";

import { issueCommandWindow, requestIdOf } from "../../../../src/store/saved/receipts/request-id.js";
import { applyReceiptSchema } from "../../../../src/store/saved/receipts/schema.js";
import { type Command, startCommand } from "../../../../src/store/saved/receipts/store.js";
import { fakeKey } from "../../../support/fake-key.js";
import { initialize, inTransaction, savedTables } from "../fixture.js";

export const key = fakeKey(7);

/** What the database's clock says until a test sets it, in epoch milliseconds. */
export const start = 1_700_000_000_000;

/** An installation with receipts, on a clock of its own that hides the one of Postgres from both sessions. */
export async function receiptTables(url: string) {
  const { session, observer } = await savedTables(url);
  await initialize(session);
  await applyReceiptSchema(session);
  await session.query(`CREATE TABLE test_clock (ms double precision NOT NULL); INSERT INTO test_clock VALUES (${String(start)});
    CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql
    AS $$ SELECT timestamptz 'epoch' + ms * interval '1 millisecond' FROM test_clock $$`);
  // Postgres looks in its own schema first unless the path names it.
  const ownClock = "SELECT set_config('search_path', current_schema() || ', pg_catalog', false)";
  await session.query(ownClock);
  await observer.query(ownClock);
  const setClock = (ms: number) => observer.query("UPDATE test_clock SET ms = $1", [ms]);
  return { session, observer, setClock };
}

/** Do `work` as a writer does: in a transaction that holds the lock of the workspace. */
export function underLock<Result>(session: Client, work: () => Promise<Result>) {
  return inTransaction(session, async () => {
    await session.query("SELECT FROM quasit_workspace FOR UPDATE");
    return work();
  });
}

export const startLocked = (session: Client, command: Command) =>
  underLock(session, () => startCommand(session, key, command));

interface Sent {
  readonly nonce?: string;
  readonly expiresAt?: number;
}

/** A command of the first epoch, whose window closes a second after the clock starts. */
export function commandOf({ nonce = "nonce-1", expiresAt = start + 1_000 }: Sent = {}): Command {
  const sender = { restoreEpoch: "0", principal: "someone@example.test" };
  return {
    ...sender,
    requestId: requestIdOf(issueCommandWindow(key, { ...sender, expiresAt }), nonce),
    operation: "publish",
    preconditions: Buffer.from("draft 1"),
    intent: Buffer.from("name: secret plan"),
  };
}

/** How far the commands have moved the draft. */
export const draftSeq = async (db: Client) =>
  (await db.query<{ draft_seq: string }>("SELECT draft_seq FROM quasit_workspace")).rows[0]?.draft_seq;

export const moveDraft = (session: Client) => session.query("UPDATE quasit_workspace SET draft_seq = draft_seq + 1");

export const receipts = async (db: Client) =>
  (await db.query<{ request_id: string; binding: Buffer }>("SELECT * FROM quasit_command_receipt ORDER BY request_id"))
    .rows;
