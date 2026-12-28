import { expect, it, vi } from "vitest";

import { codes } from "@quasit/core";
import { openServer } from "@quasit/server";

import { asAdmin, withPostgres } from "../../../store-postgres/test/database.js";
import { call } from "../support/api-workspace.js";
import { echo, fakeInference, inference, serverWorkspace } from "../support/server-workspace.js";

// Start-up opens the database, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const bound = (namespace: string) => ({
  "tasks/bound/task.yaml": inference(
    "fake/model",
    `tools:\n  - alias: list\n    target: kv/list\n    with: { namespace: "${namespace}" }\n`,
  ),
  "tasks/bound/task.md": "Go.\n",
});

withPostgres("the settings document on a Postgres database", (url, database) => {
  it("survives a restart, in a namespace no task can bind", async () => {
    // The suite's database is created empty for this file, and the first server to open it creates the tables.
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
    const settings = {
      workflows: [{ name: "tickets-quick", task: "support/sweep-tickets", trigger: { source: "s" }, enabled: false }],
    };
    const stored = await call(first.port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
    expect(stored.status).toBe(200);
    await first.server.close({ graceMs: 0 });
    const second = await open();
    try {
      expect((await call(second.port, "GET", "/settings")).json).toEqual(stored.json);
    } finally {
      await second.server.close({ graceMs: 0 });
    }
    const rows = await asAdmin("SELECT namespace FROM quasit_kv", database);
    expect(rows.rows).toEqual([{ namespace: "quasit/settings" }]);
    const reaching = await serverWorkspace({ ...echo, ...bound("quasit/settings") });
    const server = await openServer({
      workspace: reaching,
      env: { DATABASE_URL: url() },
      inference: () => Promise.resolve(fakeInference().driver),
    });
    try {
      await expect(server.engine.invoke("bound", {})).rejects.toMatchObject({ code: codes.invalid });
    } finally {
      await server.close({ graceMs: 0 });
    }
  });
});
