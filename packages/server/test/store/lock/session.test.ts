import { Client } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";

import { QuasitError } from "@quasit/core";

import { openPostgres } from "../../../src/store/open/postgres.js";
import { asAdmin, limits, withPostgres } from "../../support/store/database.js";

/** Resolve to whether `promise` settles within `ms`. */
function settlesWithin(promise: Promise<unknown>, ms: number) {
  return Promise.race([promise.then(() => true), new Promise(resolve => setTimeout(resolve, ms, false))]);
}

withPostgres("the advisory lock", (url, database) => {
  const sessions = async () => {
    const sql = "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()";
    const { rows } = await asAdmin(sql, undefined, [database]);
    return (rows[0] as { n: number }).n;
  };

  it("rejects a second server without leaving a connection, and admits one after close", async () => {
    const first = await openPostgres(url(), limits);
    try {
      const before = await sessions();
      const second = openPostgres(url(), limits);
      await expect(second).rejects.toBeInstanceOf(QuasitError);
      await expect(second).rejects.toThrow("Another server is using the database");
      await expect.poll(sessions, { timeout: 2_000 }).toBe(before);
    } finally {
      await first.close();
    }
    const third = await openPostgres(url(), limits);
    await third.runs.create({ runId: "after", task: "example", startedAt: 1 });
    await third.close();
    await third.close();
  });

  it("sets the server's keep-alive and user timeout on the session that holds the lock", async () => {
    // The lock connection is the first client openPostgres connects. The pool connects none until a store queries.
    const connect = vi.spyOn(Client.prototype, "connect");
    onTestFinished(() => {
      connect.mockRestore();
    });
    const db = await openPostgres(url(), limits);
    try {
      const lock = connect.mock.contexts[0] as Client;
      const holder = `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
      const own = await lock.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      expect((await asAdmin(holder, database)).rows).toEqual(own.rows);
      const settings = await lock.query(
        "SELECT name, setting FROM pg_settings WHERE name LIKE 'tcp_keepalives_%' OR name = 'tcp_user_timeout' ORDER BY name",
      );
      expect(settings.rows).toEqual([
        { name: "tcp_keepalives_count", setting: "3" },
        { name: "tcp_keepalives_idle", setting: "30" },
        { name: "tcp_keepalives_interval", setting: "10" },
        { name: "tcp_user_timeout", setting: "60000" },
      ]);
    } finally {
      await db.close();
    }
  });

  it("resolves lost when the lock session is terminated, but not after close", async () => {
    const closed = await openPostgres(url(), limits);
    await closed.close();
    expect(await settlesWithin(closed.lost, 300)).toBe(false);

    const db = await openPostgres(url(), limits);
    try {
      expect(await settlesWithin(db.lost, 100)).toBe(false);
      const holder = `SELECT pg_terminate_backend(pid) AS ended FROM pg_locks WHERE locktype = 'advisory' AND granted
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
      const { rows } = await asAdmin(holder, database);
      expect(rows).toEqual([{ ended: true }]);
      expect(await settlesWithin(db.lost, 2_000)).toBe(true);
    } finally {
      await db.close();
    }
  });

  it("marks no run once the lock session is gone, though the pool still works", async () => {
    const first = await openPostgres(url(), limits);
    onTestFinished(() => first.close());
    await first.runs.create({ runId: "first", task: "example", startedAt: 1 });
    const holder = `SELECT pg_terminate_backend(pid) AS ended FROM pg_locks WHERE locktype = 'advisory' AND granted
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
    expect((await asAdmin(holder, database)).rows).toEqual([{ ended: true }]);
    // A replacement takes the lock and starts a run before the first server gets to mark unfinished runs.
    const second = await openPostgres(url(), limits);
    onTestFinished(() => second.close());
    await second.runs.create({ runId: "second", task: "example", startedAt: 2 });
    const marking = first.runs.interruptUnfinished();
    await expect(marking).rejects.toBeInstanceOf(QuasitError);
    await expect(marking).rejects.toMatchObject({ code: "unavailable", message: "Lost the database lock" });
    expect(await second.runs.read("second")).toMatchObject({ status: "running" });
    expect(await second.runs.read("first")).toMatchObject({ status: "running" });
    await second.runs.append("second", { type: "ended", at: 3, status: "succeeded" });
    expect(await second.runs.read("second")).toMatchObject({ status: "succeeded" });
  });
});
