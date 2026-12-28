import { afterAll, beforeAll, expect, it } from "vitest";

import { codes, QuasitError } from "@quasit/core";
import { openPostgres } from "@quasit/store-postgres";

import { asAdmin, databaseUrl, limits, randomName, withPostgres } from "../database.js";

withPostgres("a database whose encoding is not UTF8", () => {
  const database = randomName("quasit_latin1");

  beforeAll(() =>
    asAdmin(`CREATE DATABASE ${database} ENCODING 'LATIN1' TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C'`),
  );
  afterAll(() => asAdmin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`));

  it("is refused before the schema is applied, leaving no session and no lock", async () => {
    const opening = openPostgres(databaseUrl(database), limits);
    await expect(opening).rejects.toBeInstanceOf(QuasitError);
    await expect(opening).rejects.toMatchObject({ code: codes.invalid, message: "The database encoding is not UTF8" });
    const sessions = "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1";
    await expect.poll(async () => (await asAdmin(sessions, undefined, [database])).rows as unknown).toEqual([{ n: 0 }]);
    const locks = `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory'
      AND database = (SELECT oid FROM pg_database WHERE datname = $1)`;
    expect((await asAdmin(locks, undefined, [database])).rows).toEqual([{ n: 0 }]);
    const tables = "SELECT tablename FROM pg_tables WHERE schemaname = 'public'";
    expect((await asAdmin(tables, database)).rows).toEqual([]);
  });
});
