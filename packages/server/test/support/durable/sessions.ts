import { asAdmin } from "../../../../store-postgres/test/admin.ts";

/** Autovacuum, which starts when it likes, is listed there too. */
async function countSessions(database: string, condition: string) {
  const sql = `SELECT count(*)::int AS n FROM pg_stat_activity activity
    WHERE datname = $1 AND backend_type = 'client backend' AND ${condition}`;
  return ((await asAdmin(sql, undefined, [database])).rows[0] as { n: number }).n;
}

/** The sessions clients have on the database. */
export const sessions = (database: string) => countSessions(database, "true");

/** Those that claimed leases last and have their transaction open, with no statement under way. */
export const claimsUncommitted = (database: string) =>
  countSessions(database, "state = 'idle in transaction' AND query LIKE '%quasit_leases%'");

/** The library keeps one open for as long as it holds the lock of its background jobs, which is not counted. */
const holdsNoLibraryLock =
  "NOT EXISTS (SELECT FROM pg_locks WHERE locktype = 'advisory' AND pg_locks.pid = activity.pid)";

export const openTransactions = (database: string) =>
  countSessions(database, `state LIKE 'idle in transaction%' AND ${holdsNoLibraryLock}`);
