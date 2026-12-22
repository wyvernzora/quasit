import { PGlite } from "@electric-sql/pglite";
import { createPgConfig } from "@electric-sql/pglite/node-postgres";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { codes, QuasitError } from "@quasit/core";
import {
  applySchema,
  postgresKeyValueStore,
  postgresLeaseStore,
  postgresRunStore,
  postgresTriggerStore,
  type Queryable,
} from "@quasit/store-postgres";

import { keyValueStoreContract } from "../../../test/contracts/key-value-store.js";
import { leaseStoreContract } from "../../../test/contracts/lease-store.js";
import { runStoreContract } from "../../../test/contracts/run-store.js";
import { triggerStoreContract } from "../../../test/contracts/trigger-store.js";

// PGlite serves one session. Use a Client: a Pool drops a client after any failed query, and the
// adapter hands its successor a connection that the dropped client then ends.
let pglite: PGlite;
let client: Client;

beforeAll(async () => {
  pglite = await PGlite.create();
  client = new Client(createPgConfig(pglite));
  await client.connect();
  await applySchema(client);
});

afterAll(async () => {
  await client.end();
  await pglite.close();
});

async function empty() {
  await client.query("TRUNCATE quasit_runs, quasit_run_events, quasit_trigger_states, quasit_leases, quasit_kv");
  return client;
}

describe("postgresRunStore on PGlite", () => {
  runStoreContract(async () => postgresRunStore(await empty()));
});

describe("postgresTriggerStore on PGlite", () => {
  triggerStoreContract(async () => postgresTriggerStore(await empty()));
});

describe("postgresLeaseStore on PGlite", () => {
  leaseStoreContract(async () => {
    const db = await empty();
    let clock = 1_000_000;
    return {
      store: postgresLeaseStore(db, () => clock),
      advance(ms) {
        clock += ms;
      },
    };
  });
});

describe("postgresKeyValueStore on PGlite", () => {
  keyValueStoreContract(async () => {
    const db = await empty();
    let clock = 1_000_000;
    return {
      store: postgresKeyValueStore(db, () => clock),
      advance(ms) {
        clock += ms;
      },
    };
  });
});

/** A Queryable over the PGlite client that counts the queries it sends. */
function counting(db: Queryable) {
  const counted = {
    queries: 0,
    query(text: string, values?: unknown[]) {
      counted.queries++;
      return db.query(text, values);
    },
  };
  return counted;
}

it("creates the leases table on an existing database that lacks it", async () => {
  await client.query("DROP TABLE IF EXISTS quasit_leases");
  await applySchema(client);
  const store = postgresLeaseStore(client);
  await expect(store.claim(["a"], 60, 1)).resolves.toEqual([true]);
  await expect(store.claim(["a"], 60, 1)).resolves.toEqual([false]);
  await client.query("TRUNCATE quasit_leases");
});

it("deletes expired leases during a claim, using only its own clock", async () => {
  const db = await empty();
  let clock = 1_000_000;
  const store = postgresLeaseStore(db, () => clock);
  expect(await store.claim(["old", "kept"], 1, 2)).toEqual([true, true]);
  await db.query("UPDATE quasit_leases SET expires_at = $1 WHERE key = 'kept'", [clock + 60_000]);
  clock += 1_000;
  expect(await store.claim(["new"], 60, 1)).toEqual([true]);
  const { rows } = await db.query("SELECT key, expires_at FROM quasit_leases ORDER BY key");
  expect(rows).toEqual([
    { key: "kept", expires_at: 1_060_000 },
    { key: "new", expires_at: 1_061_000 },
  ]);
});

it("sends no query for an empty list or for a key that is not valid text", async () => {
  const db = counting(await empty());
  const store = postgresLeaseStore(db);
  expect(await store.claim([], 60, 10)).toEqual([]);
  await store.release([]);
  for (const bad of ["\ud800", "a\u0000"]) {
    await expect(store.claim(["fine", bad], 60, 2)).rejects.toMatchObject({ code: codes.invalid });
    await expect(store.release(["fine", bad])).rejects.toMatchObject({ code: codes.invalid });
  }
  expect(db.queries).toBe(0);
});

it("fails a lease query as unavailable with a fixed message that quotes no key", async () => {
  const marker = "planted-key-7";
  const failing: Queryable = {
    query: (_text, values) => Promise.reject(new Error("refused " + JSON.stringify(values))),
  };
  const store = postgresLeaseStore(failing);
  for (const call of [() => store.claim([marker], 60, 1), () => store.release([marker])]) {
    const error: unknown = await call().then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(QuasitError);
    expect(error).toMatchObject({ code: codes.unavailable, message: "Database request failed" });
    expect(String((error as Error).stack)).not.toContain(marker);
    expect(((error as Error).cause as Error).message).toContain(marker);
  }
  // A failed query does not hold back the next one.
  const db = await empty();
  let failures = 1;
  const flaky: Queryable = {
    query(text, values) {
      if (failures-- > 0) return Promise.reject(new Error("down"));
      return db.query(text, values);
    },
  };
  const recovering = postgresLeaseStore(flaky);
  const [first, second] = await Promise.allSettled([recovering.claim(["a"], 60, 1), recovering.claim(["a"], 60, 1)]);
  expect(first.status).toBe("rejected");
  expect(second).toEqual({ status: "fulfilled", value: [true] });
});

it("fails a lease query that throws before it returns a promise with the same fixed message", async () => {
  const marker = "planted-key-8";
  const db = await empty();
  let throws = true;
  const throwing: Queryable = {
    query(text, values) {
      if (throws) throw new Error("refused " + JSON.stringify(values));
      return db.query(text, values);
    },
  };
  const store = postgresLeaseStore(throwing);
  for (const call of [() => store.claim([marker], 60, 1), () => store.release([marker])]) {
    const error: unknown = await call().then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(QuasitError);
    expect(error).toMatchObject({ code: codes.unavailable, message: "Database request failed" });
    expect(String((error as Error).stack)).not.toContain(marker);
    expect(((error as Error).cause as Error).message).toContain(marker);
  }
  throws = false;
  expect(await store.claim([marker], 60, 1)).toEqual([true]);
});

it("applies the schema again without changing stored data", async () => {
  const store = postgresRunStore(await empty());
  await store.create({ runId: "kept", task: "example", startedAt: 1 });
  await applySchema(client);
  await applySchema(client);
  expect(await store.read("kept")).toEqual({
    runId: "kept",
    task: "example",
    startedAt: 1,
    status: "running",
    events: [],
  });
});

it("rejects a second run with the same ID as invalid", async () => {
  const store = postgresRunStore(await empty());
  const header = { runId: "run-1", task: "example", startedAt: 1 };
  await store.create(header);
  const duplicate = store.create({ ...header, task: "other" });
  await expect(duplicate).rejects.toBeInstanceOf(QuasitError);
  await expect(duplicate).rejects.toMatchObject({ code: codes.invalid, message: "Duplicate run" });
  expect(await store.read(header.runId)).toMatchObject(header);
});

it("keeps stored text that is not JSON out of the error and keeps the parser's error as the cause", async () => {
  const db = await empty();
  // Short enough that the parser's own message quotes all of it.
  const marker = "planted7";
  await postgresRunStore(db).create({ runId: "run-1", task: "example", startedAt: 1 });
  await db.query("INSERT INTO quasit_run_events (run_id, seq, event) VALUES ('run-1', 1, $1)", [marker]);
  await db.query("INSERT INTO quasit_trigger_states (trigger_id, state) VALUES ('flow#claim', $1)", [marker]);
  const errors = [postgresRunStore(db).read("run-1"), postgresTriggerStore(db).get("flow#claim")].map(read =>
    read.then(
      () => undefined,
      (error: unknown) => error,
    ),
  );
  for (const error of await Promise.all(errors)) {
    expect(error).toBeInstanceOf(QuasitError);
    expect(error).toMatchObject({ code: codes.unavailable, message: "Database request failed" });
    expect(String((error as Error).stack)).not.toContain(marker);
    const { cause } = error as Error;
    expect(cause).toBeInstanceOf(SyntaxError);
    expect((cause as Error).message).toContain(marker);
  }
});

it("refuses, before any query, an ID or task name that is not well-formed text or holds a NUL", async () => {
  const db = await empty();
  let queries = 0;
  const counted: Queryable = {
    query(text, values) {
      queries++;
      return db.query(text, values);
    },
  };
  const runs = postgresRunStore(counted);
  const triggers = postgresTriggerStore(counted);
  // A lone surrogate would be sent as U+FFFD, so it would name this run.
  await runs.create({ runId: "run-\ufffd", task: "example", startedAt: 1 });
  queries = 0;
  for (const text of ["run-\ud800", "\udc00", "run-\u0000"]) {
    const calls = await Promise.allSettled([
      runs.create({ runId: text, task: "example", startedAt: 1 }),
      runs.create({ runId: "fine", task: text, startedAt: 1 }),
      runs.append(text, { type: "ended", at: 2, status: "succeeded" }),
      runs.read(text),
      triggers.get(text),
      triggers.set(text, { polledAt: 1 }),
    ]);
    for (const call of calls) {
      expect(call.status).toBe("rejected");
      const reason: unknown = (call as PromiseRejectedResult).reason;
      expect(reason).toBeInstanceOf(QuasitError);
      expect(reason).toMatchObject({ code: codes.invalid, message: "ID or task name is not valid text" });
    }
  }
  expect(queries).toBe(0);
  expect(await runs.read("run-\ufffd")).toEqual({
    runId: "run-\ufffd",
    task: "example",
    startedAt: 1,
    status: "running",
    events: [],
  });
  expect(await runs.read("fine")).toBeUndefined();
});

it("adds the commit column to a runs table created before it, keeping its rows, also when applied twice", async () => {
  const old = await PGlite.create();
  const db = new Client(createPgConfig(old));
  await db.connect();
  try {
    // quasit_runs as the schema created it before runs recorded a commit.
    await db.query(`CREATE TABLE quasit_runs (
      run_id text PRIMARY KEY,
      task text NOT NULL,
      started_at double precision NOT NULL,
      outcome text CHECK (outcome IN ('succeeded', 'failed', 'cancelled')),
      interrupted boolean NOT NULL DEFAULT false,
      events integer NOT NULL DEFAULT 0
    )`);
    await db.query(
      "INSERT INTO quasit_runs (run_id, task, started_at, outcome, events) VALUES ('old', 'x', 1, 'failed', 0)",
    );
    await applySchema(db);
    await applySchema(db);
    const store = postgresRunStore(db);
    const commit = "0123456789abcdef0123456789abcdef01234567";
    await store.create({ runId: "new", task: "x", startedAt: 2, commit });
    expect(await store.read("old")).toEqual({ runId: "old", task: "x", startedAt: 1, status: "failed", events: [] });
    expect(await store.read("new")).toEqual({
      runId: "new",
      task: "x",
      startedAt: 2,
      commit,
      status: "running",
      events: [],
    });
  } finally {
    await db.end();
    await old.close();
  }
});
