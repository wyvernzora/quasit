import type { Queryable } from "../../queryable.js";

/**
 * What was decided for each command, so that a caller who lost the reply gets the same one and not a second execution.
 * A receipt without a result is of a command that is still pending. The operation tells how its result is to be read.
 * The binding is a keyed digest, so that a row does not show who sent the command or what was in it.
 *
 * The floor of an epoch is the latest expiry of which a receipt may be gone. It never falls, so a command whose receipt
 * was removed stays refused when the database's clock is set back.
 */
const schema = `
CREATE TABLE IF NOT EXISTS quasit_command_receipt (
  restore_epoch bigint NOT NULL CHECK (restore_epoch >= 0),
  request_id text NOT NULL,
  expires_at bigint NOT NULL,
  operation text NOT NULL CHECK (operation <> ''),
  binding bytea NOT NULL CHECK (octet_length(binding) = 32),
  result bytea,
  PRIMARY KEY (restore_epoch, request_id)
);
CREATE INDEX IF NOT EXISTS quasit_command_receipt_finished ON quasit_command_receipt (restore_epoch, expires_at)
  WHERE result IS NOT NULL;
CREATE TABLE IF NOT EXISTS quasit_command_receipt_floor (
  restore_epoch bigint PRIMARY KEY CHECK (restore_epoch >= 0),
  retired_through bigint NOT NULL
);
`;

/** One simple query, so Postgres applies it in one implicit transaction if the caller has none. */
export async function applyReceiptSchema(db: Queryable) {
  await db.query(schema);
}
