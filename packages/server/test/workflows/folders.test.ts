import { expect, it, test, vi } from "vitest";

import { openServer } from "@quasit/server";

import { withPostgres } from "../../../store-postgres/test/database.js";
import { apiServer, call } from "../support/api-workspace.js";
import { echo, fakeInference, serverWorkspace, settingsFile } from "../support/server-workspace.js";
import { fakeTimers, gate, triggerFiles, triggerServer, workflow } from "../support/trigger-workspace.js";

// Start-up can be slow on a loaded machine, and on a database it opens a connection first.
vi.setConfig({ testTimeout: 30_000 });

/** A disabled workflow of the settings document, checked for its shape alone, filed under `folder`. */
const filed = (name: string, folder: string) => ({
  id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a1" + String(name.length % 10),
  name,
  folder,
  task: "support/sweep-tickets",
  trigger: { source: "schedule", with: { cron: "0 * * * *" } },
  enabled: false,
});

/** One segment, the most segments allowed, and Unicode in every one. */
const folders = [filed("a", "support"), filed("bb", "a/b/c/d/e/f/g/h"), filed("ccc", "Поддержка/チケット/équipe 2")];

const put = (port: number, version: number, settings: unknown) =>
  call(port, "PUT", "/settings", JSON.stringify({ version, settings }));

test("a server started with a settings file keeps each workflow's folder as sent, through a write and a read", async () => {
  const first = [filed("dddd", "from/the file")];
  const files = { ...echo, [settingsFile]: JSON.stringify({ workflows: first }) };
  const { port } = await apiServer(files);
  const started = await call(port, "GET", "/settings");
  expect(started.json).toMatchObject({ version: 1, settings: { workflows: first } });
  const stored = await put(port, 1, { workflows: folders });
  expect([stored.status, stored.json]).toEqual([
    200,
    { version: 2, settings: { workflows: folders, connections: {}, server: {} }, problems: [] },
  ]);
  expect((await call(port, "GET", "/settings")).json).toEqual(stored.json);
});

withPostgres("workflow folders on a Postgres database", url => {
  it("are kept as sent, through a write, a restart and a read", async () => {
    const workspace = await serverWorkspace(echo);
    const open = async () => {
      const server = await openServer({
        workspace,
        env: { DATABASE_URL: url() },
        apiPort: 0,
        inference: () => Promise.resolve(fakeInference().driver),
      });
      return { server, port: server.apiPort ?? 0 };
    };
    const first = await open();
    const stored = await put(first.port, 0, { workflows: folders });
    expect([stored.status, stored.json]).toEqual([
      200,
      { version: 1, settings: { workflows: folders, connections: {}, server: {} }, problems: [] },
    ]);
    await first.server.close({ graceMs: 0 });
    const second = await open();
    try {
      expect((await call(second.port, "GET", "/settings")).json).toEqual(stored.json);
    } finally {
      await second.server.close({ graceMs: 0 });
    }
  });
});

test("filing a running workflow, filing it elsewhere and taking it out of folders keep its timer and its poll", async () => {
  fakeTimers();
  const minute = 60000;
  const held = gate();
  const t: Awaited<ReturnType<typeof triggerServer>> = await triggerServer(triggerFiles({ flow: "[]" }), {
    api: true,
    handlers: {
      claim: (input, signal) => {
        if (t.calls("claim") === 2) {
          return held.hold(signal);
        }
        const at = typeof input.cursor === "number" ? input.cursor : 0;
        return { items: [at], cursor: at + 1 };
      },
    },
  });
  const polled = workflow("tickets", "flow", { source: "claim", every: 60 });
  expect((await t.put([polled])).status).toBe(200);
  await t.until(() => t.count("run finished") === 1);
  await vi.advanceTimersByTimeAsync(minute);
  await t.until(() => t.calls("claim") === 2);
  // Ten seconds into the interval, so a timer armed again by an edit would tick ten seconds late.
  await vi.advanceTimersByTimeAsync(10_000);
  for (const sent of [{ ...polled, folder: "support" }, { ...polled, folder: "support/tickets" }, polled]) {
    expect((await t.put([sent])).status).toBe(200);
  }
  held.release({ items: ["held"], cursor: 5 });
  await t.until(() => t.count("run finished") === 2);
  // The next tick comes a full interval after the one in flight, and not before.
  await vi.advanceTimersByTimeAsync(minute - 10_000 - 1);
  expect(t.calls("claim")).toBe(2);
  await vi.advanceTimersByTimeAsync(1);
  await t.until(() => t.count("run finished") === 3);
  expect(t.inputs.claim?.map(input => input.cursor)).toEqual([undefined, 1, 5]);
  expect(t.count("poll cancelled")).toBe(0);
});
