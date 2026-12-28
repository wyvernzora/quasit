import { randomBytes } from "node:crypto";

import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, it } from "vitest";

const admin = process.env.QUASIT_TEST_DATABASE_URL;
const required = process.env.QUASIT_REQUIRE_POSTGRES === "1";

/** Short limits, so a test that waits on one finishes quickly. */
export const limits = { connectionTimeoutMs: 2_000, statementTimeoutMs: 1_000 };

export function randomName(prefix: string) {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

/** The admin URL pointed at another database, optionally as another role. */
export function databaseUrl(database: string, role?: { user: string; password: string }) {
  if (!admin) {
    throw new Error("QUASIT_TEST_DATABASE_URL is not set");
  }
  const url = new URL(admin);
  url.pathname = `/${database}`;
  if (role) {
    url.username = role.user;
    url.password = role.password;
  }
  return url.toString();
}

/** Run statements as the admin, on the admin database unless another is named. */
export async function asAdmin(sql: string, database?: string, values?: unknown[]) {
  const client = new Client({ connectionString: database ? databaseUrl(database) : admin });
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}

/** A pool without the lock, for tests that act as a second writer or inspect the database. */
export function openPool(url: string) {
  const pool = new Pool({ connectionString: url });
  pool.on("error", () => undefined);
  return pool;
}

/**
 * Describe tests that need a real Postgres server, named by QUASIT_TEST_DATABASE_URL. The file gets its own
 * database, dropped afterwards. Without the variable the tests are skipped, or fail if QUASIT_REQUIRE_POSTGRES=1.
 */
export function withPostgres(name: string, tests: (url: () => string, database: string) => void) {
  const database = randomName("quasit_test");
  if (!admin && required) {
    describe(name, () => {
      it("fails because QUASIT_REQUIRE_POSTGRES=1 and QUASIT_TEST_DATABASE_URL is not set", () => {
        throw new Error("Set QUASIT_TEST_DATABASE_URL to an admin URL of a Postgres server");
      });
    });
    return;
  }
  if (!admin) {
    describe.skip(`${name} (skipped: QUASIT_TEST_DATABASE_URL is not set)`, () => {
      tests(() => "", database);
    });
    return;
  }
  describe(name, () => {
    beforeAll(() => asAdmin(`CREATE DATABASE ${database}`));
    afterAll(() => asAdmin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`));
    tests(() => databaseUrl(database), database);
  });
}
