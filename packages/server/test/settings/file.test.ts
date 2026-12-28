import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";
import { openServer, serveCommand } from "@quasit/server";

import { call } from "../support/api-workspace.js";
import { echo, fakeInference, serverWorkspace } from "../support/server-workspace.js";

import { pasted, pastedKeys, refusal } from "./keys.js";

// Start-up can be slow on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const sentId = "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11";
const yaml = `workflows:
  - id: ${sentId}
    name: tickets-quick
    task: support/sweep-tickets
    trigger: { source: schedule, with: { cron: "0 * * * *" } }
    input: { mode: quick }
    enabled: true
  - name: tickets-full
    task: support/sweep-tickets
    trigger: { source: schedule, every: 3600 }
    enabled: false
connections:
  tickets-api:
    driver: http
    baseUrl: https://tickets.internal.example
    auth: { header: Authorization, secret: tickets-token }
`;

/** A workspace holding `echo` and, at `settings.yaml`, the text given, or a directory when it is undefined. */
async function withSettings(text: string | undefined) {
  const workspace = await serverWorkspace(echo);
  const file = join(workspace, "settings.yaml");
  if (text === undefined) {
    await mkdir(file);
  } else {
    await writeFile(file, text);
  }
  return { workspace, file };
}

/**
 * Run `quasit serve` with the arguments given until it is ready or has exited, and give a way to stop it. The
 * environment holds a value under the secret's name, which no connection reads.
 */
async function serve(args: string[]) {
  const lines: string[] = [];
  const errors: string[] = [];
  const listeners: (() => void)[] = [];
  const ready = Promise.withResolvers<undefined>();
  const code = serveCommand(["serve", ...args], {
    // CLOUD_CREDENTIAL holds the value that no line may quote.
    env: { "tickets-token": "made-up-token", CLOUD_CREDENTIAL: secret },
    signals: { on: (_signal, listener) => listeners.push(listener), off: () => undefined },
    inference: () => Promise.resolve(fakeInference().driver),
    output: {
      log: (line: string) => {
        lines.push(line);
        if ((JSON.parse(line) as { msg?: string }).msg === "ready") {
          ready.resolve(undefined);
        }
      },
      error: (line: string) => errors.push(line),
    },
  });
  await Promise.race([ready.promise, code]);
  const events = lines.map(line => JSON.parse(line) as Record<string, unknown>);
  const stop = async () => {
    for (const listener of listeners) {
      listener();
    }
    return code;
  };
  return { code, events, errors, stop };
}

test("--settings stores the file as the first document, version 1, with its IDs given, its broken workflow too", async () => {
  const { workspace, file } = await withSettings(yaml);
  const serving = await serve(["--workspace", workspace, "--memory", "--settings", file, "--api-port", "0"]);
  try {
    // A memory server starts with no secrets, so the connection is broken until its secret is set.
    const [unset, broken, ready] = serving.events;
    expect(unset).toEqual({ level: "error", msg: "connection broken", name: "tickets-api", code: "secret_missing" });
    const code = "unknown_task";
    expect(broken).toEqual({ level: "error", msg: "workflow broken", workflow: sentId, name: "tickets-quick", code });
    expect(ready).toMatchObject({ msg: "ready", apiPort: expect.any(Number) as number, workflows: 1 });
    const got = await call(ready?.apiPort as number, "GET", "/settings");
    const { version, settings } = got.json as { version: number; settings: { workflows: { id: string }[] } };
    expect(version).toBe(1);
    const [kept, given] = settings.workflows;
    expect(kept?.id).toBe(sentId);
    expect(given?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(settings).toEqual({
      workflows: [
        {
          id: sentId,
          name: "tickets-quick",
          task: "support/sweep-tickets",
          trigger: { source: "schedule", with: { cron: "0 * * * *" } },
          input: { mode: "quick" },
          enabled: true,
        },
        {
          id: given?.id,
          name: "tickets-full",
          task: "support/sweep-tickets",
          trigger: { source: "schedule", every: 3600 },
          enabled: false,
        },
      ],
      connections: {
        "tickets-api": {
          driver: "http",
          baseUrl: "https://tickets.internal.example",
          auth: { header: "Authorization", secret: "tickets-token" },
        },
      },
      server: {},
    });
    const next = await call(ready?.apiPort as number, "PUT", "/settings", JSON.stringify({ version: 1, settings: {} }));
    expect(next.json).toMatchObject({ version: 2 });
  } finally {
    await expect(serving.stop()).resolves.toBe(0);
  }
});

const secret = "sk-live-51HxQqmKdD2Ta5ehUuhf7NpR4";

test.each<[string, string | undefined, (file: string) => string]>([
  ["a file that is missing", "", file => `The settings file ${file} could not be read (ENOENT)`],
  ["a directory", undefined, file => `The settings file ${file} could not be read (EISDIR)`],
  ["a YAML error", "workflows: [\n", file => `${file}: Invalid YAML (BAD_INDENT) at line 2, column 1`],
  ["an empty file", "", file => `${file}: Expected an object at /`],
  [
    "a duplicate key",
    `server:\n  onFailure: ${secret}\n  onFailure: x\n`,
    file => `${file}: Invalid YAML (DUPLICATE_KEY) at line 3, column 3`,
  ],
  [
    "an alias",
    `server: &s { onFailure: ${secret} }\nconnections: *s\n`,
    file => `${file}: Alias resolution is disabled`,
  ],
  [
    "a custom tag",
    `server: { onFailure: !secret ${secret} }\n`,
    file => `${file}: Invalid YAML (TAG_RESOLVE_FAILED) at line 1, column 22`,
  ],
  [
    "a repeated workflow name",
    yaml.replace("tickets-full", "tickets-quick"),
    file => `${file}: Duplicate workflow name at /workflows/1/name`,
  ],
  [
    "a secret where its name belongs",
    yaml.replace("tickets-token", "Bearer " + secret),
    file => `${file}: Expected a secret name of 1 to 64 of A-Z a-z 0-9 _ - at /connections/tickets-api/auth/secret`,
  ],
  [
    "secrets beside the document, which a settings write carries apart from it",
    yaml + `secrets: { tickets-token: ${secret} }\n`,
    file => `${file}: Unknown field in /`,
  ],
  [
    "a publisher whose name forges an email",
    "server: { publisher: { name: Ops <a@b>, email: ops@example.invalid } }\n",
    file => `${file}: Expected no control character, < or > at /server/publisher/name`,
  ],
])("start-up refuses %s, naming the file and the path and no value", async (name, text, message) => {
  const { workspace, file } = await withSettings(text);
  const given = name === "a file that is missing" ? join(workspace, "missing.yaml") : file;
  const serving = await serve(["--workspace", workspace, "--memory", "--settings", given, "--api-port", "0"]);
  try {
    expect(serving.events).toEqual([{ level: "error", msg: "start-up failed", workspace, error: message(given) }]);
    expect(JSON.stringify(serving.events)).not.toContain(secret.slice(-12));
  } finally {
    // A server that started anyway is stopped, so the failure is the assertion's.
    await serving.stop();
  }
  await expect(serving.code).resolves.toBe(1);
});

test("--settings without --memory is a usage error before anything is read", async () => {
  const { workspace, file } = await withSettings(yaml);
  const serving = await serve(["--workspace", workspace, "--settings", file]);
  await expect(serving.code).resolves.toBe(2);
  expect(serving.errors).toEqual([expect.stringContaining("[--memory] [--settings <file>]")]);
  expect(serving.events).toEqual([]);
});

test("an embedding host that names a settings file without memory is refused before the database is opened", async () => {
  const { workspace, file } = await withSettings(yaml);
  const opening = openServer({
    workspace,
    settings: file,
    // Nothing listens here, so a start that opened the database would fail another way.
    env: { DATABASE_URL: "postgres://quasit@127.0.0.1:9/quasit" },
    inference: () => Promise.resolve(fakeInference().driver),
  });
  await expect(opening).rejects.toMatchObject({
    code: codes.invalid,
    message: "--settings needs --memory: a server with a database keeps its own settings",
  });
});

test.each(pastedKeys)("start-up quotes no secret pasted as a key of %s", async (_case, settings, rule, path) => {
  const { workspace, file } = await withSettings(JSON.stringify(settings));
  const opening = openServer({
    workspace,
    memory: true,
    settings: file,
    env: {},
    inference: () => Promise.resolve(fakeInference().driver),
  });
  await expect(opening).rejects.toMatchObject({ code: codes.invalid, message: `${file}: ${refusal(rule, path)}` });
  const message = await opening.catch((error: unknown) => (error as Error).message);
  expect(message).not.toContain(pasted);
});
