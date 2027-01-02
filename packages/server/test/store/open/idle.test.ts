import { expect, it, onTestFinished } from "vitest";

import { openPostgres } from "../../../src/store/open/postgres.js";
import { asAdmin, limits, withPostgres } from "../../support/store/database.js";

withPostgres("an idle pool connection", (url, database) => {
  it("that the server terminates leaves the process running, and the store opens another", async () => {
    // Seen without changing how the exception is handled, so this test fails as well as the run.
    const uncaught: unknown[] = [];
    const monitor = (error: unknown) => uncaught.push(error);
    process.on("uncaughtExceptionMonitor", monitor);
    onTestFinished(() => {
      process.off("uncaughtExceptionMonitor", monitor);
    });
    const db = await openPostgres(url(), limits);
    onTestFinished(() => db.close());
    await db.keyValues.set("run", "1", "running");
    // Every client of the database but this one and the one with the lock: the pool's idle connection. The cleanup by
    // the database itself is a session as well, for a moment.
    const pool = `SELECT pg_terminate_backend(pid) AS ended FROM pg_stat_activity
      WHERE datname = current_database() AND backend_type = 'client backend' AND pid <> pg_backend_pid()
      AND pid NOT IN (SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted)`;
    expect((await asAdmin(pool, database)).rows).toEqual([{ ended: true }]);
    const gone = `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()
      AND backend_type = 'client backend' AND pid <> pg_backend_pid()`;
    await expect.poll(async () => (await asAdmin(gone, database)).rows as unknown).toEqual([{ n: 1 }]);
    // Long enough for the client to read the termination and fail the idle connection.
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(uncaught).toEqual([]);
    await db.keyValues.set("run", "1", "ended");
    expect(await db.keyValues.get("run", "1")).toEqual({ value: "ended" });
  });
});
