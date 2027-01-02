import { expect, it } from "vitest";

import { QuasitError } from "@quasit/core";

import { openPostgres } from "../../../src/store/open/postgres.js";
import { databaseUrl, limits, openPool, withPostgres } from "../../support/store/database.js";

withPostgres("the statement timeout", (url, database) => {
  it("rejects a statement that waits past it, and the store works afterwards", async () => {
    const statementTimeoutMs = 300;
    const db = await openPostgres(url(), { ...limits, statementTimeoutMs });
    const blocker = openPool(databaseUrl(database));
    const holder = await blocker.connect();
    try {
      // Another session holds the table, so the store's write waits on the lock until the server cancels it.
      await holder.query("BEGIN");
      await holder.query("LOCK TABLE quasit_kv IN ACCESS EXCLUSIVE MODE");
      const started = performance.now();
      const error: unknown = await db.keyValues.set("run", "1", 1).catch((rejection: unknown) => rejection);
      const elapsed = performance.now() - started;
      expect(error).toBeInstanceOf(QuasitError);
      expect(elapsed).toBeGreaterThanOrEqual(statementTimeoutMs - 50);
      // The client-side query timeout is one second later. The server must have cancelled the statement.
      expect(elapsed).toBeLessThan(statementTimeoutMs + 700);
      await holder.query("ROLLBACK");
      await db.keyValues.set("run", "1", 2);
      expect(await db.keyValues.get("run", "1")).toEqual({ value: 2 });
    } finally {
      holder.release();
      await blocker.end();
      await db.close();
    }
  });
});
