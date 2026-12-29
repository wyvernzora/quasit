import { randomBytes } from "node:crypto";

import { expect, it, onTestFinished, vi } from "vitest";

import { codes } from "@quasit/core";
import { type LogEntry, openServer } from "@quasit/server";

import { asAdmin, withPostgres } from "../../../store-postgres/test/database.js";
import { call } from "../support/api-workspace.js";
import { echo, fakeInference, serverWorkspace } from "../support/server-workspace.js";

// Start-up opens the database, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

/** A made-up value, which no answer, log line or row may hold in the clear. */
const value = "Bearer made-up-postgres-9b2e";
const off = { code: "secrets_off", message: "The secret store is off: set QUASIT_ENCRYPTION_KEY to keep secrets" };

withPostgres("secrets on a Postgres database", (url, database) => {
  /** Open a server on the database with the key given, or none, and close it when the test finishes. */
  async function open(encryptionKey?: string) {
    const workspace = await serverWorkspace(echo);
    const entries: LogEntry[] = [];
    const server = await openServer({
      workspace,
      env: { DATABASE_URL: url() },
      encryptionKey,
      apiPort: 0,
      inference: () => Promise.resolve(fakeInference().driver),
      log: entry => entries.push(entry),
    });
    const close = () => server.close({ graceMs: 0 });
    // Closing is idempotent, so a test that fails before it closes a server leaves no lock behind.
    onTestFinished(close);
    return { server, port: server.apiPort ?? 0, entries, close };
  }

  it("are sealed in the database, kept across a restart, unreadable under another key and off without one", async () => {
    const key = randomBytes(32).toString("base64");
    const first = await open(key);
    expect(await call(first.port, "GET", "/secrets")).toMatchObject({ json: { enabled: true, secrets: [] } });
    expect((await call(first.port, "PUT", "/secrets/token", JSON.stringify({ value }))).status).toBe(204);
    expect((await call(first.port, "PUT", "/secrets/kept", JSON.stringify({ value: "made-up-kept" }))).status).toBe(
      204,
    );
    await first.close();
    const { rows } = await asAdmin("SELECT name, value FROM quasit_secrets ORDER BY name", database);
    const sealed = rows as { name: string; value: string }[];
    expect(sealed.map(row => row.name)).toEqual(["kept", "token"]);
    for (const row of sealed) {
      const { ciphertext = "" } = JSON.parse(row.value) as { ciphertext?: string };
      expect(Buffer.from(ciphertext, "base64url").length).toBeGreaterThan(0);
      expect(row.value + Buffer.from(ciphertext, "base64url").toString("latin1")).not.toContain("made-up");
    }

    const again = await open(key);
    const listed = await call(again.port, "GET", "/secrets");
    expect(listed.json).toEqual({
      enabled: true,
      secrets: [
        { name: "kept", updatedAt: expect.any(Number) as number },
        { name: "token", updatedAt: expect.any(Number) as number },
      ],
    });
    await again.close();

    const other = await open(randomBytes(32).toString("base64"));
    const unreadable = await call(other.port, "GET", "/secrets");
    expect(unreadable.json).toEqual({
      enabled: true,
      secrets: [
        { name: "kept", updatedAt: expect.any(Number) as number, unreadable: true },
        { name: "token", updatedAt: expect.any(Number) as number, unreadable: true },
      ],
    });
    expect((await call(other.port, "PUT", "/secrets/token", JSON.stringify({ value }))).status).toBe(204);
    expect((await call(other.port, "GET", "/secrets")).json).toMatchObject({
      secrets: [{ name: "kept", unreadable: true }, { name: "token" }],
    });
    expect((await call(other.port, "GET", "/secrets")).json).not.toHaveProperty(["secrets", 1, "unreadable"]);
    await other.close();

    const keyless = await open();
    expect(await call(keyless.port, "GET", "/secrets")).toMatchObject({
      status: 200,
      json: { enabled: false, secrets: [] },
    });
    for (const [method, body] of [
      ["PUT", JSON.stringify({ value })],
      ["DELETE", undefined],
    ] as const) {
      const refused = await call(keyless.port, method, "/secrets/token", body);
      expect([refused.status, refused.json]).toEqual([403, off]);
    }
    // Even a request that breaks every rule is refused as off, before it is checked or its body read.
    const oversized = await call(keyless.port, "PUT", "/secrets/x.y", "x".repeat(70_000));
    expect([oversized.status, oversized.json]).toEqual([403, off]);
    const misnamed = await call(keyless.port, "DELETE", "/secrets/x.y");
    expect([misnamed.status, misnamed.json]).toEqual([403, off]);
    await keyless.close();
    expect(JSON.stringify([listed, unreadable, first.entries, again.entries, other.entries])).not.toContain("made-up");
  });

  it("answer unavailable while the store cannot be reached, and the server stays up", async () => {
    const serving = await open(randomBytes(32).toString("base64"));
    try {
      await asAdmin("ALTER TABLE quasit_secrets RENAME TO quasit_secrets_away", database);
      const answers = [
        await call(serving.port, "GET", "/secrets"),
        await call(serving.port, "PUT", "/secrets/token", JSON.stringify({ value })),
        await call(serving.port, "DELETE", "/secrets/token"),
      ];
      expect(answers.map(answer => [answer.status, answer.json])).toEqual(
        Array(3).fill([503, { code: codes.unavailable }]),
      );
      await asAdmin("ALTER TABLE quasit_secrets_away RENAME TO quasit_secrets", database);
      expect((await call(serving.port, "PUT", "/secrets/token", JSON.stringify({ value }))).status).toBe(204);
      expect(JSON.stringify(answers) + JSON.stringify(serving.entries)).not.toContain("made-up");
    } finally {
      await serving.close();
    }
  });
});
