import { PGlite } from "@electric-sql/pglite";
import { createPgConfig } from "@electric-sql/pglite/node-postgres";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

import { codes, QuasitError } from "@quasit/core";

import { postgresKeyValueStore } from "../../../src/store/key-values/store.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { applySchema } from "../../../src/store/schema.js";

// PGlite serves one session, so the tests share one Client.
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

beforeEach(async () => {
  await client.query("TRUNCATE quasit_kv");
});

async function rejection(call: () => Promise<unknown>) {
  return call().then(
    () => undefined,
    (reason: unknown) => reason,
  );
}

it("deletes expired rows of every namespace when any key is set, using only its own clock", async () => {
  let clock = 1_000_000;
  const store = postgresKeyValueStore(client, () => clock);
  await store.set("one", "expired", 1, 1);
  await store.set("two", "expired", 1, 1);
  await store.set("one", "later", 1, 60);
  await store.set("one", "permanent", 1);
  await store.set("one", "reset", 1, 1);
  clock += 1_000;
  await store.set("one", "reset", 2, 1);
  const { rows } = await client.query(
    "SELECT namespace, key, value, expires_at FROM quasit_kv ORDER BY namespace, key",
  );
  expect(rows).toEqual([
    { namespace: "one", key: "later", value: "1", expires_at: 1_060_000 },
    { namespace: "one", key: "permanent", value: "1", expires_at: null },
    { namespace: "one", key: "reset", value: "2", expires_at: 1_002_000 },
  ]);
});

it("sends no query for a namespace, key, prefix, after, value, time-to-live or limit it refuses", async () => {
  let queries = 0;
  const counted: Queryable = {
    query(text, values) {
      queries++;
      return client.query(text, values);
    },
  };
  const store = postgresKeyValueStore(counted);
  for (const bad of ["\ud800", "a\u0000"]) {
    for (const call of [
      () => store.get("ns", bad),
      () => store.set(bad, "key", 1),
      () => store.delete("ns", bad),
      () => store.list("ns", { prefix: bad, limit: 1 }),
      () => store.list("ns", { after: bad, limit: 1 }),
    ]) {
      expect(await rejection(call)).toMatchObject({ code: codes.invalid });
    }
  }
  const loose = store as unknown as Record<"get" | "set" | "list", (...args: unknown[]) => Promise<unknown>>;
  for (const call of [
    () => loose.set("ns", "key", undefined),
    () => loose.set("ns", "key", 1, Number.NaN),
    () => loose.list("ns", { limit: -1 }),
    () => loose.list("ns", { limit: 1e20 }),
    () => loose.get(1, "key"),
    () => loose.list("ns", { after: null, limit: 1 }),
  ]) {
    expect(await rejection(call)).toMatchObject({ code: codes.invalid });
  }
  expect(queries).toBe(0);
});

it("fails every operation as unavailable with a fixed message that quotes no key or value", async () => {
  const marker = "planted-7";
  const failing: Queryable = {
    query: (_text, values) => Promise.reject(new Error("refused " + JSON.stringify(values))),
  };
  const throwing: Queryable = {
    query(_text, values) {
      throw new Error("refused " + JSON.stringify(values));
    },
  };
  for (const db of [failing, throwing]) {
    const store = postgresKeyValueStore(db);
    for (const call of [
      () => store.get("ns", marker),
      () => store.set("ns", "key", { marker }, 60),
      () => store.delete(marker, "key"),
      () => store.list("ns", { prefix: marker, limit: 1 }),
    ]) {
      const error = await rejection(call);
      expect(error).toBeInstanceOf(QuasitError);
      expect(error).toMatchObject({ code: codes.unavailable, message: "Database request failed" });
      expect(String((error as Error).stack)).not.toContain(marker);
      expect(((error as Error).cause as Error).message).toContain(marker);
    }
  }
});

it("keeps stored text that is not JSON out of the error and keeps the parser's error as the cause", async () => {
  const marker = "planted8";
  await client.query("INSERT INTO quasit_kv (namespace, key, value) VALUES ('ns', 'key', $1)", [marker]);
  const store = postgresKeyValueStore(client);
  for (const call of [() => store.get("ns", "key"), () => store.list("ns", { limit: 1 })]) {
    const error = await rejection(call);
    expect(error).toMatchObject({ code: codes.unavailable, message: "Database request failed" });
    expect(String((error as Error).stack)).not.toContain(marker);
    expect((error as Error).cause).toBeInstanceOf(SyntaxError);
  }
});

it("fails every operation as unavailable when the clock throws, without throwing at the call", async () => {
  const store = postgresKeyValueStore(client, () => {
    throw new Error("no clock");
  });
  for (const call of [
    () => store.get("ns", "key"),
    () => store.set("ns", "key", 1),
    () => store.set("ns", "key", 1, 60),
    () => store.list("ns", { limit: 1 }),
  ]) {
    // A call that threw instead of returning a promise would throw out of `rejection` and fail the test.
    expect(await rejection(call)).toMatchObject({
      code: codes.unavailable,
      message: "Database request failed",
      cause: { message: "no clock" },
    });
  }
});

/** Let every pending promise continuation run, without waiting for any time to pass. */
function settle() {
  return new Promise(resolve => setImmediate(resolve));
}

it("never returns an entry that had expired before it became visible, and sweeps at the time a set is sent", async () => {
  let clock = 0;
  const reads = Promise.withResolvers<undefined>();
  const writes = Promise.withResolvers<undefined>();
  const held: Queryable = {
    async query(text, values) {
      await (text.startsWith("SELECT") ? reads : writes).promise;
      return client.query(text, values);
    },
  };
  await postgresKeyValueStore(client, () => clock).set("ns", "old", 0, 0.15);
  const store = postgresKeyValueStore(held, () => clock);
  const before = [store.get("ns", "x"), store.list("ns", { limit: 10 })];
  await settle();
  clock = 100;
  const writing = store.set("ns", "x", 1, 1);
  await settle();
  clock = 200;
  const after = [store.get("ns", "x"), store.list("ns", { limit: 10 })];
  await settle();
  clock = 1_200;
  writes.resolve(undefined);
  reads.resolve(undefined);
  await writing;
  expect(await Promise.all([...before, ...after])).toEqual([undefined, [], undefined, []]);
  const { rows } = await client.query("SELECT key, expires_at FROM quasit_kv ORDER BY key");
  expect(rows).toEqual([{ key: "x", expires_at: 1_100 }]);
});

it("runs the operation queued behind a failed one", async () => {
  let failures = 1;
  const flaky: Queryable = {
    query(text, values) {
      if (failures-- > 0) {
        return Promise.reject(new Error("down"));
      }
      return client.query(text, values);
    },
  };
  const store = postgresKeyValueStore(flaky);
  const [first, second] = await Promise.allSettled([store.set("ns", "a", 1), store.set("ns", "b", 2)]);
  expect(first).toMatchObject({ status: "rejected", reason: { code: codes.unavailable } });
  expect(second).toEqual({ status: "fulfilled", value: undefined });
  expect(await store.get("ns", "b")).toEqual({ value: 2 });
});
