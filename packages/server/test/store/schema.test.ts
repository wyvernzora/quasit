import { it } from "vitest";

import { openPostgres } from "../../src/store/open/postgres.js";
import { databaseUrl, limits, openPool, withPostgres } from "../support/store/database.js";

withPostgres("opening a database whose schema is up to date", (url, database) => {
  it("does not wait on another session's open transaction that has read the runs table", async () => {
    await (await openPostgres(url(), limits)).close();
    const reader = openPool(databaseUrl(database));
    const holder = await reader.connect();
    try {
      // A pg_dump, or an open psql transaction, holds an access share lock on the table until it ends.
      await holder.query("BEGIN");
      await holder.query("SELECT count(*) FROM quasit_runs");
      await (await openPostgres(url(), limits)).close();
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
      await reader.end();
    }
  });
});
