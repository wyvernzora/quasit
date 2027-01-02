import { expect, it } from "vitest";

import { openPostgres } from "../../src/store/open/postgres.js";
import { applySchema } from "../../src/store/schema.js";
import { databaseUrl, limits, openPool, withPostgres } from "../support/store/database.js";

withPostgres("opening a database whose schema is up to date", (url, database) => {
  it("does not wait on another session's open transaction that has read a table of it", async () => {
    await (await openPostgres(url(), limits)).close();
    const reader = openPool(databaseUrl(database));
    const holder = await reader.connect();
    try {
      // A pg_dump, or an open psql transaction, holds an access share lock on the table until it ends.
      await holder.query("BEGIN");
      await holder.query("SELECT count(*) FROM quasit_kv");
      await (await openPostgres(url(), limits)).close();
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
      await reader.end();
    }
  });
});

withPostgres("a database of a release that had no waits", url => {
  it("gets their table and keeps all rows, also when the schema is applied again", async () => {
    const pool = openPool(url());
    const rowsOf = async (table: string) => (await pool.query(`SELECT * FROM ${table}`)).rows as unknown[];
    try {
      await applySchema(pool);
      await pool.query("DROP TABLE quasit_run_wait");
      await pool.query("INSERT INTO quasit_run_cancellation VALUES ('one', 'ada', 5, 'lost')");
      await pool.query("INSERT INTO quasit_run_interruption VALUES ('one', 5, 'timeout', 1, '0', 1)");
      await applySchema(pool);
      await pool.query("INSERT INTO quasit_run_wait VALUES ('wait', 'one', '0/0', 1, 'time', 5, 6)");
      await applySchema(pool);
      expect(await rowsOf("quasit_run_cancellation")).toMatchObject([{ run_id: "one", actor: "ada" }]);
      expect(await rowsOf("quasit_run_interruption")).toMatchObject([{ run_id: "one", reason: "timeout" }]);
      expect(await rowsOf("quasit_run_wait")).toMatchObject([{ id: "wait", run_id: "one" }]);
    } finally {
      await pool.end();
    }
  });
});
