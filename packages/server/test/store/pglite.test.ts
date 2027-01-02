import { PGlite } from "@electric-sql/pglite";
import { createPgConfig } from "@electric-sql/pglite/node-postgres";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { postgresKeyValueStore } from "../../src/store/key-values/store.js";
import { applySchema } from "../../src/store/schema.js";
import { keyValueStoreContract } from "../../../../test/contracts/key-value-store.js";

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

describe("postgresKeyValueStore on PGlite", () => {
  keyValueStoreContract(async () => {
    await client.query("TRUNCATE quasit_kv");
    let clock = 1_000_000;
    return {
      store: postgresKeyValueStore(client, () => clock),
      advance(ms) {
        clock += ms;
      },
    };
  });
});

it("applies the schema again without changing stored data", async () => {
  const store = postgresKeyValueStore(client);
  await store.set("kept", "one", 1);
  await applySchema(client);
  await applySchema(client);
  expect(await store.get("kept", "one")).toEqual({ value: 1 });
});
