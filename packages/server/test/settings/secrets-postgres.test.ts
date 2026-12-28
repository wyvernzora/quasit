import { randomBytes } from "node:crypto";

import { expect, it, onTestFinished, vi } from "vitest";

import { openServer } from "@quasit/server";

import { serve } from "../../../driver-mcp/test/server.js";
import { withPostgres } from "../../../store-postgres/test/database.js";
import { call } from "../support/api-workspace.js";
import { fakeInference, serverWorkspace } from "../support/server-workspace.js";

// Start-up opens the database and a run starts a task worker, either of which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const value = "fake-value-postgres-3f7a";

/** A task that posts through the connection `tickets-api` and returns the status it got. */
const files = {
  "tasks/post/task.yaml":
    "description: Post through the connection\ndriver: typescript\ninput: { type: object }\n" +
    "output: { type: object }\ntools:\n  - alias: tickets\n    target: tickets-api/request\n",
  "tasks/post/task.ts":
    "export default async (input, { tools }) => ({ status: (await tools.tickets({ method: 'POST', path: '/t' })).status });\n",
};

withPostgres("a settings write that sets secrets on a Postgres database", url => {
  /** Open a server on the database with the key given, or none, and close it when the test finishes. */
  async function open(encryptionKey?: string) {
    const server = await openServer({
      workspace: await serverWorkspace(files),
      env: { DATABASE_URL: url() },
      encryptionKey,
      apiPort: 0,
      inference: () => Promise.resolve(fakeInference().driver),
    });
    const close = () => server.close({ graceMs: 0 });
    onTestFinished(close);
    return { server, port: server.apiPort ?? 0, close };
  }

  it("stores the document and the secret, both read back after a restart, and refuses it without a key", async () => {
    const stub = await serve((_, response) => response.writeHead(201).end());
    const key = randomBytes(32).toString("base64");
    const auth = { header: "Authorization", secret: "tickets-token" };
    const settings = { workflows: [], connections: { "tickets-api": { driver: "http", baseUrl: stub.origin, auth } } };
    const body = (version: number) => JSON.stringify({ version, settings, secrets: { "tickets-token": value } });
    const first = await open(key);
    const stored = await call(first.port, "PUT", "/settings", body(0));
    expect([stored.status, stored.json]).toMatchObject([200, { version: 1, problems: [] }]);
    await first.close();

    const again = await open(key);
    expect((await call(again.port, "GET", "/settings")).json).toMatchObject({ version: 1, settings, problems: [] });
    expect((await call(again.port, "GET", "/secrets")).json).toMatchObject({ secrets: [{ name: "tickets-token" }] });
    await again.server.engine.invoke("post", {});
    expect(stub.received.map(({ headers }) => headers.authorization)).toEqual([value]);
    await again.close();

    const keyless = await open();
    const refused = await call(keyless.port, "PUT", "/settings", body(1));
    expect([refused.status, refused.json]).toMatchObject([403, { code: "secrets_off" }]);
    expect((await call(keyless.port, "GET", "/settings")).json).toMatchObject({ version: 1 });
  });
});
