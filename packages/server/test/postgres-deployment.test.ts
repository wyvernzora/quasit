import { once } from "node:events";
import { createServer } from "node:net";

import { expect, it, onTestFinished, vi } from "vitest";

import { openServer } from "@quasit/server";

import { commit } from "../../../test/git-fixture.js";
import { asAdmin, databaseUrl, openPool, withPostgres } from "../../store-postgres/test/database.js";

import { call } from "./api-workspace.js";
import { echoing, repository } from "./ref-workspace.js";
import { fakeInference, put } from "./server-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const holder = `SELECT pg_terminate_backend(pid) AS ended FROM pg_locks WHERE locktype = 'advisory' AND granted
  AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;

withPostgres("the deployed commit on a Postgres database", (url, database) => {
  /** The stored deployed commit, as the JSON text the store keeps. */
  const stored = async () =>
    (await asAdmin("SELECT value FROM quasit_kv WHERE namespace = 'quasit/deployment'", database)).rows as unknown[];
  const open = (workspace: string, apiPort = 0) =>
    openServer({
      workspace,
      ref: "main",
      env: { DATABASE_URL: url() },
      apiPort,
      inference: () => Promise.resolve(fakeInference().driver),
    });
  /** Take `mode` on the key-value table in a transaction of another session, and return what commits it. */
  async function lockEntries(mode: string) {
    const pool = openPool(databaseUrl(database));
    onTestFinished(() => pool.end());
    const blocker = await pool.connect();
    onTestFinished(() => {
      blocker.release();
    });
    await blocker.query("BEGIN");
    await blocker.query(`LOCK TABLE quasit_kv IN ${mode} MODE`);
    return () => blocker.query("COMMIT");
  }
  /** Wait until one statement waits for a lock, then terminate the session that holds the server's lock. */
  async function terminateWhenBlocked() {
    const waiting = "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'";
    const waiters = async () => ((await asAdmin(waiting, undefined, [database])).rows[0] as { n: number }).n;
    await expect.poll(waiters, { timeout: 10_000 }).toBe(1);
    expect((await asAdmin(holder, database)).rows).toEqual([{ ended: true }]);
  }

  it("is not stored by a first start that fails after the database opened", async () => {
    const taken = createServer();
    onTestFinished(() => {
      taken.close();
    });
    taken.listen(0, "127.0.0.1");
    await once(taken, "listening");
    const { port } = taken.address() as { port: number };
    const { root } = await repository(echoing("first"));
    await expect(open(root, port)).rejects.toMatchObject({ code: "EADDRINUSE" });
    expect(await stored()).toEqual([]);
  });

  it("is not stored by a first start whose write a table lock held while the lock session was terminated", async () => {
    await asAdmin("DELETE FROM quasit_kv", database);
    const { root } = await repository(echoing("first"));
    // Reads go on, so start-up reads that no commit is stored and only its write waits.
    const release = await lockEntries("EXCLUSIVE");
    const opening = open(root);
    opening.catch(() => undefined);
    await terminateWhenBlocked();
    await release();
    await expect(opening).rejects.toMatchObject({ code: "unavailable" });
    expect(await stored()).toEqual([]);
  });

  it("is not stored by a pull whose write a table lock held while the lock session was terminated", async () => {
    await asAdmin("DELETE FROM quasit_kv", database);
    const { root, head } = await repository(echoing("first"));
    const server = await open(root);
    onTestFinished(() => server.close({ graceMs: 0 }));
    expect(await stored()).toEqual([{ value: JSON.stringify(head) }]);
    await put(root, echoing("second"));
    commit(root);
    const release = await lockEntries("ACCESS EXCLUSIVE");
    const pulling = call(server.apiPort ?? 0, "POST", "/pull", "").catch(() => undefined);
    await terminateWhenBlocked();
    await server.lost;
    await release();
    await pulling;
    await server.close({ graceMs: 0 });
    expect(await stored()).toEqual([{ value: JSON.stringify(head) }]);
  });
});
