import { beforeAll, expect, it, onTestFinished } from "vitest";

import { openPostgres } from "@quasit/store-postgres";

import { asAdmin, createDatabase, databaseUrl, limits, randomName } from "../../../store-postgres/test/database.js";
import { testDatabaseUrl } from "../../../store-postgres/test/database-url.js";
import { durableProcess } from "../support/durable/child.ts";

// Without a usable URL the file fails once.
beforeAll(testDatabaseUrl);

/** Open Quasit's stores on the database, as its server would, until the test finishes. */
async function openServerStores(database: string) {
  const stores = await openPostgres(databaseUrl(database), limits);
  onTestFinished(() => stores.close());
  return stores;
}

it("two workers each run a workflow under one ID and see only their own", async () => {
  const databases = [randomName("quasit_test"), randomName("quasit_test")] as const;
  const first = durableProcess();
  const second = durableProcess();
  await Promise.all([first.ask("open", databases[0]), second.ask("open", databases[1])]);
  // One ID for both: in a shared database the second start would return the first one's run.
  const both = await Promise.all([first.ask("greet", "one"), second.ask("greet", "one")]);
  expect(both).toEqual(["hello one", "hello one"]);
  expect(await first.ask("greet", "only-first")).toBe("hello only-first");
  expect(await first.ask("steps", "one")).toEqual(["greet", "store"]);
  expect(await second.ask("steps", "one")).toEqual(["greet", "store"]);
  expect(await first.ask("workflows")).toEqual([
    ["one", "SUCCESS"],
    ["only-first", "SUCCESS"],
  ]);
  expect(await second.ask("workflows")).toEqual([["one", "SUCCESS"]]);
  const stored = await asAdmin("SELECT key, value FROM quasit_kv", databases[1]);
  expect(stored.rows).toEqual([{ key: "one", value: '"hello one"' }]);
});

it("a server opens on each worker's database, reads what its workflow stored and refuses a second server", async () => {
  for (const database of [randomName("quasit_test"), randomName("quasit_test")]) {
    const worker = durableProcess();
    await worker.ask("open", database);
    const server = await openServerStores(database);
    await worker.ask("greet", database);
    expect(await server.keyValues.get("greeting", database)).toEqual({ value: `hello ${database}` });
    await expect(openServerStores(database)).rejects.toThrow("Another server is using the database");
  }
});

it("a worker refuses a database that exists and leaves it as it was", async () => {
  const database = randomName("quasit_test");
  const drop = await createDatabase(database);
  onTestFinished(async () => {
    await drop();
  });
  await asAdmin("CREATE TABLE kept ()", database);
  const refusal = `database "${database}" already exists`;
  await expect(durableProcess().ask("open", database)).rejects.toThrow(refusal);
  await expect(durableProcess().ask("openInChild", database)).rejects.toThrow(refusal);
  const tables = await asAdmin(
    "SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema !~ '^(pg_|information_schema)'",
    database,
  );
  expect(tables.rows).toEqual([{ table_schema: "public", table_name: "kept" }]);
});
