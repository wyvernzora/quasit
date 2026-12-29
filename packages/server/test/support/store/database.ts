import { randomBytes } from "node:crypto";

import { Pool } from "pg";
import { beforeAll, describe } from "vitest";

import { asAdmin, databaseUrl } from "./admin.ts";

export { asAdmin, databaseUrl };

/** Short limits, so a test that waits on one finishes quickly. */
export const limits = { connectionTimeoutMs: 2_000, statementTimeoutMs: 1_000 };

export function randomName(prefix: string) {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

/** A pool without the lock, for tests that act as a second writer or inspect the database. */
export function openPool(url: string) {
  const pool = new Pool({ connectionString: url });
  pool.on("error", () => undefined);
  return pool;
}

/** Create a database and return what drops it, so that a name that was taken is never dropped. */
export async function createDatabase(database: string, options = "") {
  await asAdmin(`CREATE DATABASE ${database} ${options}`);
  return () => asAdmin(`DROP DATABASE ${database} WITH (FORCE)`);
}

/** Create a role that can log in and return what drops it. */
export async function createRole(role: { user: string; password: string }) {
  await asAdmin(`CREATE ROLE ${role.user} LOGIN PASSWORD '${role.password}'`);
  return () => asAdmin(`DROP ROLE ${role.user}`);
}

/**
 * Describe tests that need a real Postgres server, named by QUASIT_TEST_DATABASE_URL. The file gets its own
 * database, dropped afterwards. Without the variable the tests fail.
 */
export function withPostgres(name: string, tests: (url: () => string, database: string) => void) {
  const database = randomName("quasit_test");
  describe(name, () => {
    beforeAll(() => createDatabase(database));
    tests(() => databaseUrl(database), database);
  });
}
