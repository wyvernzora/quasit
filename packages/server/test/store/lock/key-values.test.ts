import { Client } from "pg";
import { expect, it, onTestFinished } from "vitest";

import { openPostgres } from "../../../src/store/open/postgres.js";
import { asAdmin, databaseUrl, limits, withPostgres } from "../../support/store/database.js";

const holder = `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted
  AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;

withPostgres("the key-value store on the lock session", (url, database) => {
  /** The keys stored in the namespace. */
  const rows = async (namespace: string) =>
    (await asAdmin("SELECT key FROM quasit_kv WHERE namespace = $1", database, [namespace])).rows as unknown[];
  const terminate = async () => {
    const { rows: ended } = await asAdmin(
      `SELECT pg_terminate_backend(pid) AS ended FROM (${holder}) AS held`,
      database,
    );
    expect(ended).toEqual([{ ended: true }]);
  };

  it("writes while the lock is held, and refuses a write once the lock session is gone", async () => {
    const db = await openPostgres(url(), limits);
    onTestFinished(() => db.close());
    await db.lockedKeyValues.set("locked", "held", "yes");
    await expect(db.lockedKeyValues.get("locked", "held")).resolves.toEqual({ value: "yes" });
    await terminate();
    await expect(db.lost).resolves.toBeUndefined();
    const writing = db.lockedKeyValues.set("locked", "after", "late");
    await expect(writing).rejects.toMatchObject({ code: "unavailable", message: "Lost the database lock" });
    expect(await rows("locked")).toEqual([{ key: "held" }]);
  });

  it("drops a write that a table lock held while the lock session was terminated", async () => {
    // Long enough that the blocked statement is still waiting when its session is terminated.
    const db = await openPostgres(url(), { ...limits, statementTimeoutMs: 10_000 });
    onTestFinished(() => db.close());
    const blocker = new Client({ connectionString: databaseUrl(database) });
    await blocker.connect();
    onTestFinished(() => blocker.end());
    await blocker.query("BEGIN");
    await blocker.query("LOCK TABLE quasit_kv IN ACCESS EXCLUSIVE MODE");
    const writing = db.lockedKeyValues.set("blocked", "commit", "late");
    writing.catch(() => undefined);
    const waiting = "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'";
    await expect
      .poll(async () => ((await asAdmin(waiting, undefined, [database])).rows[0] as { n: number }).n, {
        timeout: 5_000,
      })
      .toBe(1);
    await terminate();
    await blocker.query("COMMIT");
    await expect(writing).rejects.toMatchObject({ code: "unavailable" });
    expect(await rows("blocked")).toEqual([]);
  });
});
