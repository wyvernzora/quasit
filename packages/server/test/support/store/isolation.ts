import { setTimeout as delay } from "node:timers/promises";

import { escapeIdentifier, Pool } from "pg";

import { trackedSockets } from "../../../src/store/open/sockets.js";

import { asAdmin, limits, randomName } from "./database.js";
import { testDatabaseUrl } from "./database-url.js";

/** How many sessions a scope opens at most, so that many scopes at once stay within the server's limit. */
const maxSessions = 2;

export interface ScopeOptions {
  /** Shows in the schema's name which worker made it. It need not be unique, since every scope gets a random suffix. */
  readonly worker?: number;
  /** Fills the schema. If it fails, the scope is closed before the failure is passed on. */
  readonly setup?: (pool: Pool) => Promise<unknown>;
}

export interface Scope {
  /** Also the `application_name` of the scope's sessions. */
  readonly schema: string;
  /**
   * An unqualified table name means the scope's schema alone, unless it names a temporary or system table. This holds
   * while sessions leave their `search_path` alone: one that sets it keeps it for the next borrower.
   */
  readonly pool: Pool;
  /** Ends every session, even one that is borrowed or runs a statement, then drops the schema. Every call returns the one teardown. */
  close(): Promise<void>;
}

/**
 * Create a private schema in the test database, with a pool that sees only it. It separates tables and their rows. It
 * does not separate what belongs to the whole database, such as an advisory lock or a table that a statement names with
 * its schema. A test of those needs a database of its own, from `withPostgres`.
 */
export async function openScope(options: ScopeOptions = {}): Promise<Scope> {
  const { worker = Number(process.env.VITEST_POOL_ID), setup } = options;
  const schema = randomName(`quasit_scope_w${String(worker)}`);
  // Disposed in reverse order on a failure below, and each entry follows the creation it undoes.
  await using owned = new AsyncDisposableStack();
  await asAdmin(`CREATE SCHEMA ${escapeIdentifier(schema)}`);
  owned.defer(async () => {
    await endSessions(schema);
    await asAdmin(`DROP SCHEMA ${escapeIdentifier(schema)} CASCADE`);
  });
  const { pool, end } = scopedPool(schema);
  owned.defer(end);
  await setup?.(pool);
  const kept = owned.move();
  let closed: Promise<void> | undefined;
  return { schema, pool, close: () => (closed ??= kept.disposeAsync()) };
}

/** End what the server still runs for a scope: it does not notice during a statement that the connection has closed. */
async function endSessions(schema: string) {
  const sql = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE application_name = $1 AND datname = current_database()`;
  let found: number | null;
  do {
    found = (await asAdmin(sql, undefined, [schema])).rowCount;
  } while (found);
}

/** `end` closes every connection without waiting for a borrower, whose statement then fails. */
function scopedPool(schema: string) {
  const sockets = trackedSockets();
  const pool = new Pool({
    connectionString: testDatabaseUrl(),
    max: maxSessions,
    stream: sockets.stream,
    application_name: schema,
    // A startup option rather than a SET, so no session starts without it. Leaving out `public` hides what is shared.
    options: `-c search_path=${escapeIdentifier(schema)}`,
    connectionTimeoutMillis: limits.connectionTimeoutMs,
    statement_timeout: limits.statementTimeoutMs,
    idle_in_transaction_session_timeout: limits.statementTimeoutMs,
  });
  pool.on("error", () => undefined);
  // The pool listens only while a session is idle, and an error of a borrowed one must not end the process.
  pool.on("connect", client => client.on("error", () => undefined));
  const end = async () => {
    // Not awaited, since it settles only once every borrower has released its session.
    void pool.end();
    await sockets.end(() => Promise.resolve(), 0);
    if (pool.waitingCount > 0) {
      // A pool that has ended leaves whoever waits for a session to this limit.
      await delay(limits.connectionTimeoutMs);
    }
  };
  return { pool, end };
}
