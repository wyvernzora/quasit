import { randomBytes } from "node:crypto";

import { Client, type Pool, type QueryResult } from "pg";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { startLockSession } from "../../../src/store/lock/session.js";
import type { Queryable } from "../../../src/store/queryable.js";

import { asAdmin, limits, randomName, withPostgres } from "./database.js";
import { openScope, type ScopeOptions } from "./isolation.js";

vi.mock("node:crypto", { spy: true });

/** The same table and key in every scope, written so that scopes sharing a table would overwrite each other. */
function entry(value: string) {
  return async (pool: Pool) => {
    await pool.query("CREATE TABLE IF NOT EXISTS entries (key text PRIMARY KEY, value text NOT NULL)");
    await pool.query("INSERT INTO entries VALUES ('same', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [
      value,
    ]);
  };
}

async function valueIn(pool: Pool) {
  const { rows } = await pool.query<{ value: string }>("SELECT value FROM entries WHERE key = 'same'");
  return rows[0]?.value;
}

async function scopeForTest(options: ScopeOptions) {
  const scope = await openScope(options);
  onTestFinished(() => scope.close());
  return scope;
}

/** What the server still holds of a scope. */
async function remains(schema: string) {
  const { rows } = await asAdmin(
    `SELECT (SELECT count(*)::int FROM pg_namespace WHERE nspname = $1) AS schemas,
      (SELECT count(*)::int FROM pg_stat_activity WHERE application_name = $1) AS sessions`,
    undefined,
    [schema],
  );
  return rows[0] as { schemas: number; sessions: number };
}

async function schemaOf(pool: Pool) {
  const { rows } = await pool.query<{ schema: string }>("SELECT current_schema() AS schema");
  return rows[0]?.schema ?? "";
}

/** How many statements the server is running for a scope. */
async function running(schema: string) {
  const sql = "SELECT FROM pg_stat_activity WHERE application_name = $1 AND state = 'active'";
  return (await asAdmin(sql, undefined, [schema])).rowCount;
}

describe("a scope", () => {
  it("keeps its own rows beside other workers and a suite with the same worker number", async () => {
    const [first, second, sameWorker] = await Promise.all([
      scopeForTest({ worker: 1, setup: entry("first") }),
      scopeForTest({ worker: 2, setup: entry("second") }),
      scopeForTest({ worker: 1, setup: entry("same worker") }),
    ]);
    const pools = [first.pool, second.pool, sameWorker.pool];
    // Two reads at once in each scope, so that both of its sessions take part.
    const read = await Promise.all([...pools, ...pools].map(valueIn));
    expect(read).toEqual(["first", "second", "same worker", "first", "second", "same worker"]);
    expect(pools.map(pool => pool.totalCount)).toEqual([2, 2, 2]);
    await first.close();
    await entry("changed")(second.pool);
    expect(await Promise.all([second.pool, sameWorker.pool].map(valueIn))).toEqual(["changed", "same worker"]);
  });

  it("does not find a table of the public schema by its unqualified name", async () => {
    const table = randomName("shared");
    await asAdmin(`CREATE TABLE public.${table} ()`);
    onTestFinished(async () => {
      await asAdmin(`DROP TABLE public.${table}`);
    });
    const { pool } = await scopeForTest({});
    await expect(pool.query(`SELECT FROM ${table}`)).rejects.toThrow(`relation "${table}" does not exist`);
  });

  it("leaves a schema whose name was taken to its owner, and opens under another name", async () => {
    const owner = await scopeForTest({ worker: 1, setup: entry("owner") });
    const suffix = Buffer.from(owner.schema.slice(-12), "hex");
    vi.mocked(randomBytes).mockImplementationOnce(() => suffix);
    const setup = vi.fn(entry("intruder"));
    const collided = openScope({ worker: 1, setup });
    await expect(collided).rejects.toThrow(`schema "${owner.schema}" already exists`);
    expect(setup).not.toHaveBeenCalled();
    expect((await remains(owner.schema)).schemas).toBe(1);
    expect(await valueIn(owner.pool)).toBe("owner");
    const retried = await scopeForTest({ worker: 1, setup });
    expect(retried.schema).not.toBe(owner.schema);
    expect(await Promise.all([owner.pool, retried.pool].map(valueIn))).toEqual(["owner", "intruder"]);
  });

  it("removes only its own schema when its setup fails in a transaction", async () => {
    const other = await scopeForTest({ setup: entry("other") });
    let schema = "";
    const failing = openScope({
      setup: async pool => {
        schema = await schemaOf(pool);
        const client = await pool.connect();
        // One query, since the server ends a session that idles in a transaction.
        await client.query("BEGIN; CREATE TABLE entries (key text)");
        throw new Error("setup failed");
      },
    });
    await expect(failing).rejects.toThrow("setup failed");
    expect(schema).toMatch(/^quasit_scope_w\d+_[0-9a-f]{12}$/);
    expect(await remains(schema)).toEqual({ schemas: 0, sessions: 0 });
    expect(await valueIn(other.pool)).toBe("other");
  });

  it("leaves nothing each time an assertion fails with a session borrowed in a transaction", async () => {
    for (const round of ["one", "two"]) {
      const scope = await openScope({ setup: entry(round) });
      const failing = async () => {
        const client = await scope.pool.connect();
        expect(await remains(scope.schema)).toEqual({ schemas: 1, sessions: 1 });
        // One query, since the server ends a session that idles in a transaction. Nothing after this depends on the session.
        const sent = await client.query("BEGIN; UPDATE entries SET value = 'uncommitted' RETURNING value");
        const results = sent as unknown as QueryResult[];
        expect(results[1]?.rows).toEqual([{ value: round }]);
      };
      try {
        await expect(failing()).rejects.toThrow("expected [ { value: 'uncommitted' } ] to deeply equal");
      } finally {
        await scope.close();
      }
      await scope.close();
      expect(await remains(scope.schema)).toEqual({ schemas: 0, sessions: 0 });
    }
  });

  it.each<[string, (pool: Pool) => Queryable | Promise<Queryable>]>([
    ["the pool", pool => pool],
    ["a borrowed session", pool => pool.connect()],
  ])("ends a statement that %s still runs before it closes", async (_, sessionOf) => {
    const scope = await scopeForTest({});
    const session = await sessionOf(scope.pool);
    // Without a limit only the close can end the statement. The pool lends its one idle session again.
    await session.query("SET statement_timeout = 0");
    const settled = vi.fn();
    session.query("SELECT pg_sleep(30)").then(settled, settled);
    await expect.poll(() => running(scope.schema), { timeout: 4_000 }).toBe(1);
    await scope.close();
    expect(await remains(scope.schema)).toEqual({ schemas: 0, sessions: 0 });
    expect(settled).toHaveBeenCalledOnce();
  });

  it("settles a query that still waits for a session before it closes", async () => {
    const scope = await scopeForTest({});
    await Promise.all([scope.pool.connect(), scope.pool.connect()]);
    const settled = vi.fn();
    scope.pool.query("SELECT 1").then(settled, settled);
    await scope.close();
    expect(settled).toHaveBeenCalledOnce();
  });

  it("ends a statement that a failed setup left running", async () => {
    let schema = "";
    const failing = openScope({
      setup: async pool => {
        schema = await schemaOf(pool);
        await pool.query("SET statement_timeout = 0");
        await Promise.all([pool.query("SELECT pg_sleep(30)"), pool.query("SELECT FROM missing")]);
      },
    });
    await expect(failing).rejects.toThrow('relation "missing" does not exist');
    expect(await remains(schema)).toEqual({ schemas: 0, sessions: 0 });
  });

  it("gives every call of close the end of the one teardown", async () => {
    const scope = await openScope();
    const first = scope.close();
    await scope.close();
    expect(await remains(scope.schema)).toEqual({ schemas: 0, sessions: 0 });
    await first;
  });

  it("reports a failed teardown to every call of close", async () => {
    const scope = await openScope();
    onTestFinished(async () => {
      vi.unstubAllEnvs();
      await asAdmin(`DROP SCHEMA ${scope.schema}`);
    });
    vi.stubEnv("QUASIT_TEST_DATABASE_URL", "postgres://nobody@127.0.0.1:1/none");
    await expect(scope.close()).rejects.toThrow("ECONNREFUSED");
    await expect(scope.close()).rejects.toThrow("ECONNREFUSED");
  });

  it("lends two sessions at most, each with the short limits", async () => {
    const { pool } = await scopeForTest({});
    const clients = await Promise.all([pool.connect(), pool.connect()]);
    const refused = vi.fn();
    pool.connect().catch(refused);
    expect([pool.totalCount, pool.waitingCount]).toEqual([2, 1]);
    for (const client of clients) {
      const { rows } = await client.query(
        "SELECT name, setting FROM pg_settings WHERE name IN ('statement_timeout', 'idle_in_transaction_session_timeout')",
      );
      expect(rows.map(row => (row as { setting: string }).setting)).toEqual(["1000", "1000"]);
    }
    await expect.poll(() => refused.mock.calls, { timeout: 4_000 }).toHaveLength(1);
  });
});

// The lock belongs to the whole database, so these clients contend in one that no other suite uses.
withPostgres("the server's lock on a database of its own", url => {
  function newClient() {
    const client = new Client({
      connectionString: url(),
      connectionTimeoutMillis: limits.connectionTimeoutMs,
      statement_timeout: limits.statementTimeoutMs,
    });
    onTestFinished(() => client.end());
    return client;
  }

  it("goes to one of two clients that ask at once, then to another once both have closed", async () => {
    const clients = [newClient(), newClient()];
    const started = await Promise.allSettled(clients.map(startLockSession));
    const refusals = started.filter(result => result.status === "rejected").map(result => result.reason as unknown);
    expect(refusals).toEqual([expect.objectContaining({ code: "unavailable" })]);
    await Promise.all(clients.map(client => client.end()));
    await expect(startLockSession(newClient())).resolves.toBeUndefined();
  });
});
