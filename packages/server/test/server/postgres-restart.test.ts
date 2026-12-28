import { once } from "node:events";
import { createServer } from "node:net";

import { expect, it, onTestFinished } from "vitest";

import { codes } from "@quasit/core";
import { openServer, type Server } from "@quasit/server";

import { asAdmin, databaseUrl, openPool, withPostgres } from "../../../store-postgres/test/database.js";
import { echo, fakeInference, inference, serverWorkspace } from "../support/server-workspace.js";
import { named } from "../support/trigger-workspace.js";

import { countingFiles, databaseServer, tree } from "./postgres-workspace.js";

/** The items of every run of the workflow, oldest first. */
async function flowItems(server: Server) {
  const found: { startedAt: number; items: unknown }[] = [];
  for await (const summary of server.engine.runs.list()) {
    if (summary.task !== "flow") {
      continue;
    }
    const trace = await server.engine.runs.read(summary.runId);
    const first = trace?.events[0];
    const input = first?.type === "started" ? (first.input?.value as { items?: unknown }) : undefined;
    found.push({ startedAt: summary.startedAt, items: input?.items });
  }
  return found.sort((a, b) => a.startedAt - b.startedAt).map(run => run.items);
}

withPostgres("the server on a Postgres database", (url, database) => {
  it("keeps run history and cursors across a restart and writes nothing under the workspace", async () => {
    const workspace = await serverWorkspace(countingFiles(60));
    const before = await tree(workspace);

    const first = await databaseServer(workspace, url());
    expect(first.server.history).toBe("postgres");
    await first.until("run finished");
    await first.server.close({ graceMs: 0 });
    // An ordinary close is no loss of the database.
    const lost = await Promise.race([first.server.lost.then(() => true), new Promise(r => setTimeout(r, 100, false))]);
    expect(lost).toBe(false);
    expect(first.seen("database lost")).toBe(0);
    expect((await asAdmin("SELECT state FROM quasit_trigger_states", database)).rows).toEqual([
      { state: expect.stringContaining('"cursor":1') as unknown },
    ]);

    const second = await databaseServer(workspace, url());
    await second.until("run finished");
    // The second server's source was polled with the cursor the first stored, so its run holds the next item.
    expect(await flowItems(second.server)).toEqual([[0], [1]]);
    await second.server.close({ graceMs: 0 });
    expect(await tree(workspace)).toEqual(before);
  });
});

withPostgres("the server on a Postgres database that stops answering", (url, database) => {
  it("logs a trigger state read that times out, within the statement timeout, and keeps ticking", async () => {
    const workspace = await serverWorkspace(countingFiles(1));
    const t = await databaseServer(workspace, url());
    await t.until("run finished");
    const blocker = openPool(databaseUrl(database));
    const holder = await blocker.connect();
    try {
      // Another session holds the table, so the tick's read waits until the server's 5 s statement timeout ends it.
      await holder.query("BEGIN");
      await holder.query("LOCK TABLE quasit_trigger_states IN ACCESS EXCLUSIVE MODE");
      const locked = performance.now();
      await t.until("poll failed", 1, 10_000);
      const elapsed = performance.now() - locked;
      expect(t.entries.filter(entry => entry.msg === "poll failed")).toEqual([
        { level: "error", msg: "poll failed", ...named("flow#claim"), error: codes.internal },
      ]);
      // At most one tick interval before the read starts, then the timeout, which the client bounds a second later.
      expect(elapsed).toBeGreaterThan(4_000);
      expect(elapsed).toBeLessThan(7_500);
      expect(t.seen("tick skipped")).toBeGreaterThan(0);
      await holder.query("ROLLBACK");
    } finally {
      holder.release();
      await blocker.end();
    }
    const finished = t.seen("run finished");
    await t.until("run finished", finished + 1);
    expect(t.seen("poll failed")).toBe(1);
  }, 20_000);
});

withPostgres("start-up on a Postgres database", url => {
  it("releases the database when a later stage fails", async () => {
    const taken = createServer();
    onTestFinished(() => {
      taken.close();
    });
    taken.listen(0);
    await once(taken, "listening");
    const { port } = taken.address() as { port: number };
    const workspace = await serverWorkspace(echo);
    const env = { DATABASE_URL: url() };
    await expect(
      openServer({ workspace, env, healthPort: port, inference: () => Promise.resolve(fakeInference().driver) }),
    ).rejects.toMatchObject({ code: "EADDRINUSE" });
    const refused = new Error("No inference");
    await expect(openServer({ workspace, env, inference: () => Promise.reject(refused) })).rejects.toBe(refused);
    // Each failed start released the lock, or this one would be refused.
    const t = await databaseServer(workspace, url());
    expect(t.server.history).toBe("postgres");
  });

  it("opens the database chosen when start-up begins, even if DATABASE_URL is removed later", async () => {
    const workspace = await serverWorkspace(echo);
    const env: Record<string, string | undefined> = { DATABASE_URL: url() };
    const opening = openServer({ workspace, env, inference: () => Promise.resolve(fakeInference().driver) });
    delete env.DATABASE_URL;
    const server = await opening;
    onTestFinished(() => server.close({ graceMs: 0 }));
    expect(server.history).toBe("postgres");
  });
});

withPostgres("an embedded server losing its database lock", (url, database) => {
  it("logs the loss once and cancels its runs without grace", async () => {
    const workspace = await serverWorkspace({
      "tasks/hold/task.yaml": inference("fake/hold"),
      "tasks/hold/task.md": "Wait.\n",
    });
    const fake = fakeInference();
    const entries: unknown[] = [];
    const server = await openServer({
      workspace,
      env: { DATABASE_URL: url() },
      inference: () => Promise.resolve(fake.driver),
      log: entry => entries.push(entry),
    });
    onTestFinished(() => server.close({ graceMs: 0 }));
    const run = await server.engine.start("hold", {});
    await fake.holding(1);
    const holder = `SELECT pg_terminate_backend(pid) AS ended FROM pg_locks WHERE locktype = 'advisory' AND granted
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
    expect((await asAdmin(holder, database)).rows).toEqual([{ ended: true }]);
    await server.lost;
    await expect(run.result).rejects.toMatchObject({ code: codes.cancelled });
    // A close that asks for grace returns the shutdown the loss began, which has closed the database by now.
    await server.close({ graceMs: 60_000 });
    expect(entries).toEqual([{ level: "error", msg: "database lost" }]);
    // The pool outlived the lock connection, so the run recorded its outcome before the database closed.
    const sql = "SELECT outcome FROM quasit_runs WHERE run_id = $1";
    expect((await asAdmin(sql, database, [run.runId])).rows).toEqual([{ outcome: "cancelled" }]);
  });
});
