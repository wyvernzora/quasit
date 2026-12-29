import type { Client } from "pg";

import { codes, QuasitError } from "@quasit/core";

import { applySchema } from "../schema.js";

/** Take the session-level advisory lock that makes this the only Quasit server on the database. */
const takeLock = "SELECT pg_try_advisory_lock(124748960065908) AS held";

/**
 * The database's side of the lock session: probe an idle peer after 30 s, every 10 s, and drop it after 3 unanswered
 * probes, or once sent data has gone unacknowledged for 60 s, so the lock of a dead server is released in about a
 * minute instead of the two hours of Linux defaults. Over a Unix-domain socket Postgres ignores all four.
 */
const keepAlive = `SET tcp_keepalives_idle = 30; SET tcp_keepalives_interval = 10;
SET tcp_keepalives_count = 3; SET tcp_user_timeout = 60000`;

/** Connect the lock session, take the lock, check the encoding and apply the schema, in that order. */
export async function startLockSession(client: Client) {
  await client.connect();
  await client.query(keepAlive);
  const { rows } = await client.query<{ held: boolean }>(takeLock);
  if (!rows[0]?.held) {
    throw new QuasitError(codes.unavailable, "Another server is using the database");
  }
  // Text in any other encoding cannot hold every string, so a write could fail or read back changed.
  const encoding = await client.query<{ server_encoding: string }>("SHOW server_encoding");
  if (encoding.rows[0]?.server_encoding !== "UTF8") {
    throw new QuasitError(codes.invalid, "The database encoding is not UTF8");
  }
  await applySchema(client);
}
