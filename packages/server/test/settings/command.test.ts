import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, onTestFinished, test, vi } from "vitest";

import { settingsCommand, settingsUsage } from "@quasit/client";
import { openServer } from "@quasit/server";

import { apiServer, call, putSecrets } from "../support/api-workspace.js";
import { echo, fakeInference, serverWorkspace } from "../support/server-workspace.js";

// Start-up can be slow on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

/** A task that a scheduled workflow can start: it takes the poll's items. */
const files = {
  ...echo,
  "tasks/sweep/task.yaml":
    "description: Sweep\ndriver: typescript\noutput: { type: object }\n" +
    "input: { type: object, properties: { items: { type: array }, mode: { type: string } }, required: [items] }\n",
  "tasks/sweep/task.ts": "export default (input: object) => ({ ...input });\n",
};

/** A document with a workflow of each kind, a connection and a server setting; the second workflow is given an ID. */
const sent = {
  workflows: [
    {
      id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11",
      name: "echo-yearly",
      task: "sweep",
      trigger: { source: "schedule", with: { cron: "0 0 1 1 *" } },
      input: { mode: "quick" },
      enabled: true,
    },
    { name: "echo-hourly", task: "sweep", trigger: { source: "schedule", every: 3600 }, enabled: false },
  ],
  connections: {
    "tickets-api": {
      driver: "http",
      baseUrl: "https://tickets.internal.example",
      auth: { header: "Authorization", secret: "tickets-token" },
    },
  },
  server: { captureConversation: true },
};

/** A made-up value for the connection's secret, so a server holds the connection as usable. No answer may carry it. */
const token = "made-up-tickets-token-7c41";
const env = { "tickets-token": token };

/** A server whose stored document is `sent`, with the document as it stored it. */
async function source() {
  const { port } = await apiServer(files, undefined, env);
  const stored = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings: sent }));
  expect(stored.status).toBe(200);
  return { port, settings: (stored.json as { settings: unknown }).settings };
}

/** Run the command against the server on `port`, expecting status 0 and nothing on stderr. Resolves with its output. */
async function succeeding(port: number, args: string[]) {
  const output = { log: vi.fn(), error: vi.fn() };
  const status = await settingsCommand([...args, "--server", `http://127.0.0.1:${String(port)}`], output);
  expect({ status, error: output.error.mock.calls, lines: output.log.mock.calls.length }).toEqual({
    status: 0,
    error: [],
    lines: 1,
  });
  return (output.log.mock.calls[0] as [string])[0];
}

/** A file holding `text`, removed when the test finishes. */
async function file(text: string) {
  const directory = await mkdtemp(join(tmpdir(), "quasit-settings-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "settings.json");
  await writeFile(path, text + "\n");
  return path;
}

test("an export is a --settings file that gives a new server the same document, IDs included", async () => {
  const from = await source();
  const exported = await succeeding(from.port, ["export"]);
  expect(JSON.parse(exported)).toEqual(from.settings);
  expect(exported).not.toContain(token);
  const server = await openServer({
    workspace: await serverWorkspace(files),
    memory: true,
    settings: await file(exported),
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fakeInference().driver),
    log: () => undefined,
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  // A secret is not part of the document: the new server holds it once it is set.
  await putSecrets(server.apiPort ?? 0, env);
  const got = await call(server.apiPort ?? 0, "GET", "/settings");
  expect(got.text).not.toContain(token);
  expect(got.json).toEqual({ version: 1, settings: from.settings, problems: [] });
});

test("settings exported from one server and applied to one with none give it the same document", async () => {
  const from = await source();
  const exported = await succeeding(from.port, ["export"]);
  const to = await apiServer(files, undefined, env);
  const applied = await succeeding(to.port, ["apply", await file(exported)]);
  expect(JSON.parse(applied)).toEqual({ version: 1, problems: [] });
  const got = await call(to.port, "GET", "/settings");
  expect([exported, applied, got.text].filter(text => text.includes(token))).toEqual([]);
  expect(got.json).toEqual({ version: 1, settings: from.settings, problems: [] });
});

test("apply replaces the whole document, so what the file leaves out is gone", async () => {
  const to = await source();
  const applied = await succeeding(to.port, ["apply", await file("server: { captureConversation: false }")]);
  expect(JSON.parse(applied)).toEqual({ version: 2, problems: [] });
  const got = await call(to.port, "GET", "/settings");
  const settings = { workflows: [], connections: {}, server: { captureConversation: false } };
  expect(got.json).toEqual({ version: 2, settings, problems: [] });
});

test("apply sends a file's secrets as part of the document, which the server refuses, so nothing is set", async () => {
  const to = await apiServer(files);
  const output = { log: vi.fn(), error: vi.fn() };
  const path = await file(JSON.stringify({ ...sent, secrets: env }));
  const status = await settingsCommand(["apply", path, "--server", `http://127.0.0.1:${String(to.port)}`], output);
  expect({ status, log: output.log.mock.calls, error: output.error.mock.calls }).toEqual({
    status: 1,
    log: [],
    error: [['The server answered 400 invalid: "body/settings must NOT have additional properties"']],
  });
  expect((await call(to.port, "GET", "/settings")).json).toMatchObject({ version: 0 });
  expect((await call(to.port, "GET", "/secrets")).json).toEqual({ enabled: true, secrets: [] });
});

test("the quasit executable runs the client's settings command", async () => {
  const main = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
  const child = spawn(process.execPath, [main, "settings"], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const [code] = (await once(child, "exit")) as [number | null];
  expect({ code, stderr }).toEqual({ code: 1, stderr: settingsUsage + "\n" });
});
