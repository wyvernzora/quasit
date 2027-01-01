import { Pool } from "pg";

import { trackedSockets } from "./sockets.js";
import { endTimeoutMs } from "./stores.js";

/** As long as the stores wait for a session and for a statement. */
const waitMs = 5_000;
/** For one transaction. Whoever takes a session for one stops waiting for it by then. */
const transactionMs = 10_000;

/**
 * Sessions of their own on the database of the stores, for reads and for transactions that need not hold the lock. The
 * database ends whatever takes too long there, so nobody who waits for it waits for ever.
 */
export function limitedPool(connectionString: string) {
  const sockets = trackedSockets();
  const pool = new Pool({
    connectionString,
    stream: sockets.stream,
    connectionTimeoutMillis: waitMs,
    statement_timeout: waitMs,
    idle_in_transaction_session_timeout: waitMs,
    // For a server that stops answering. Its own limit comes first.
    query_timeout: waitMs + 1_000,
    options: `-c transaction_timeout=${String(transactionMs)}`,
  });
  // An idle connection that fails leaves the pool, and the next query opens another.
  pool.on("error", () => undefined);
  return { pool, close: () => sockets.end(() => pool.end(), endTimeoutMs) };
}
