import { PGlite } from "@electric-sql/pglite";
import { createPgConfig } from "@electric-sql/pglite/node-postgres";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { applySchema } from "../../../src/store/schema.js";
import { postgresSecretStore } from "../../../src/store/secrets/store.js";
import { secretStoreContract } from "../../../../../test/contracts/secret-store.js";
import { asSecretStore } from "../../support/store/as-secret-store.js";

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
  await client.query("TRUNCATE quasit_secrets");
});

describe("postgresSecretStore on PGlite", () => {
  secretStoreContract(() => {
    let clock = 1_000_000;
    return {
      store: asSecretStore(postgresSecretStore(client, () => clock)),
      advance(ms) {
        clock += ms;
      },
      now: () => clock,
    };
  });

  it("gives each string as it was set, with its name and its time", async () => {
    const store = postgresSecretStore(client, () => 1);
    await store.set("token", '{"any":"string é"}');
    expect(await store.list()).toEqual([{ name: "token", value: '{"any":"string é"}', updatedAt: 1 }]);
  });
});
