import { once } from "node:events";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";

import { expect, it, onTestFinished, vi } from "vitest";

import { openServer } from "@quasit/server";

import { commit, git } from "../../../../test/git-fixture.js";
import { asAdmin, databaseUrl, openPool, withPostgres } from "../../../store-postgres/test/database.js";
import { call } from "../support/api-workspace.js";
import { echoing, repository } from "../support/ref-workspace.js";
import { fakeInference, put } from "../support/server-workspace.js";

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

  it("is not stored by a start whose files do not load, so the next start loads what the ref names then", async () => {
    await asAdmin("DELETE FROM quasit_kv", database);
    const { root } = await repository({ ...echoing("first"), "tasks/bad/task.yaml": "description: Bad\n" });
    const broken = await open(root);
    expect(broken.tasks).toBe(0);
    await broken.close({ graceMs: 0 });
    expect(await stored()).toEqual([]);
    await rm(join(root, "tasks/bad"), { recursive: true });
    const fixed = commit(root);
    const server = await open(root);
    onTestFinished(() => server.close({ graceMs: 0 }));
    expect([server.commit, server.tasks]).toEqual([fixed, 1]);
    expect(await stored()).toEqual([{ value: JSON.stringify(fixed) }]);
  });

  it("that stops loading still refuses a pull of a ref that does not descend from it", async () => {
    await asAdmin("DELETE FROM quasit_kv", database);
    const { root, head } = await repository(echoing("first"));
    await (await open(root)).close({ graceMs: 0 });
    expect(await stored()).toEqual([{ value: JSON.stringify(head) }]);
    // The stored commit no longer loads once the object of one of its files is gone.
    const blob = git(root, "rev-parse", `${head}:tasks/echo/task.ts`);
    await rm(join(root, ".git/objects", blob.slice(0, 2), blob.slice(2)));
    git(root, "checkout", "-q", "--orphan", "orphan");
    await put(root, echoing("orphan"));
    const orphan = commit(root);
    git(root, "branch", "-q", "-f", "main", orphan);
    const server = await open(root);
    onTestFinished(() => server.close({ graceMs: 0 }));
    expect([server.commit, server.tasks]).toEqual([head, 0]);
    const answer = await call(server.apiPort ?? 0, "POST", "/pull", "");
    expect([answer.status, answer.json]).toEqual([409, { code: "not_fast_forward" }]);
    expect([server.commit, await stored()]).toEqual([head, [{ value: JSON.stringify(head) }]]);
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
