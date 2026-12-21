import { PGlite } from "@electric-sql/pglite";
import { createPgConfig } from "@electric-sql/pglite/node-postgres";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { codes, QuasitError } from "@quasit/core";
import { applySchema, postgresRunStore, postgresTriggerStore, type Queryable } from "@quasit/store-postgres";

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
  await client.query("TRUNCATE quasit_runs, quasit_run_events, quasit_trigger_states");
  return client;
}

describe("postgresRunStore on PGlite", () => {
  runStoreContract(async () => postgresRunStore(await empty()));
});

describe("postgresTriggerStore on PGlite", () => {
  triggerStoreContract(async () => postgresTriggerStore(await empty()));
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
