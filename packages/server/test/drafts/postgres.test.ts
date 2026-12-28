import { expect, it, vi } from "vitest";

import { openServer } from "@quasit/server";

import { asAdmin, withPostgres } from "../../../store-postgres/test/database.js";
import { call } from "../support/api-workspace.js";
import { echoing, repository } from "../support/ref-workspace.js";
import { fakeInference } from "../support/server-workspace.js";

// Start-up opens the database and reads a commit, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

withPostgres("drafts on a Postgres database", (url, database) => {
  it("survive a restart of the server, in their own namespace, and no version is given again after it", async () => {
    const { root, head } = await repository(echoing("first"));
    const open = async () => {
      const server = await openServer({
        workspace: root,
        ref: "main",
        publish: true,
        env: { DATABASE_URL: url() },
        apiPort: 0,
        inference: () => Promise.resolve(fakeInference().driver),
      });
      return { server, port: server.apiPort ?? 0 };
    };
    const first = await open();
    const overlay = { ...echoing("draft"), "tasks/old/task.yaml": null };
    const body = JSON.stringify({ version: 0, overlay });
    const gone = await call(first.port, "PUT", "/drafts/gone", body);
    expect(gone.status).toBe(200);
    expect((await call(first.port, "DELETE", "/drafts/gone")).status).toBe(200);
    const stored = await call(first.port, "PUT", "/drafts/fix", body);
    const times = { createdAt: expect.any(Number) as number, updatedAt: expect.any(Number) as number };
    expect(stored.json).toEqual({ name: "fix", version: expect.any(Number) as number, base: head, ...times });
    const { version, createdAt, updatedAt } = stored.json as { version: number; createdAt: number; updatedAt: number };
    expect(version).toBeGreaterThan((gone.json as { version: number }).version);
    await first.server.close({ graceMs: 0 });
    const second = await open();
    try {
      const read = await call(second.port, "GET", "/drafts/fix");
      expect(read.json).toEqual({ name: "fix", version, base: head, createdAt, updatedAt, overlay });
      const again = await call(second.port, "PUT", "/drafts/gone", body);
      expect(again.status).toBe(200);
      expect((again.json as { version: number }).version).toBeGreaterThan(version);
    } finally {
      await second.server.close({ graceMs: 0 });
    }
    const rows = await asAdmin("SELECT key FROM quasit_kv WHERE namespace = 'quasit/drafts' ORDER BY key", database);
    expect(rows.rows).toEqual([{ key: "fix" }, { key: "gone" }]);
  });
});
