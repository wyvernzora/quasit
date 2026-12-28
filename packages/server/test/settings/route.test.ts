import { expect, test, vi } from "vitest";

import {
  codes,
  type Engine,
  inMemoryKeyValueStore,
  inMemoryRunStore,
  inMemorySecretStore,
  runReader,
  type TaskCatalog,
} from "@quasit/core";

import { apiApp } from "../../src/api/app.js";
import { connectionGate } from "../../src/connections/gate.js";
import { connectionHolder } from "../../src/connections/holder.js";
import { secretKeeper } from "../../src/secrets/keeper.js";
import { serverGate } from "../../src/settings/server-gate.js";
import { settingsKeeper } from "../../src/settings/keeper.js";
import { settingsParts } from "../../src/settings/parts.js";
import { workflowGate } from "../../src/workflows/gate.js";
import { heldResponse } from "../support/api-document.js";

/** The API's app over stubs, with the settings kept in `store`. */
function settingsApp(store = inMemoryKeyValueStore()) {
  const keeper = settingsKeeper(store);
  const deployed = () => Promise.resolve({ tasks: new Map(), mounts: [] });
  const notifier = { send: vi.fn(), watch: vi.fn() };
  const parts = settingsParts(
    connectionGate(
      connectionHolder(() => "secret_missing"),
      vi.fn(),
      notifier,
    ),
    serverGate({}, vi.fn(), vi.fn()),
  );
  const stored = { version: 0, settings: { workflows: [], connections: {}, server: {} } };
  const app = apiApp(
    {
      engine: {} as Engine,
      tasks: {} as TaskCatalog,
      reader: runReader(inMemoryRunStore(), () => true),
      notifier: { send: vi.fn(), watch: vi.fn() },
      log: vi.fn(),
      track: () => undefined,
      maxBytes: () => 64,
      tokens: () => Promise.resolve([]),
      contracts: () => Promise.resolve({ tools: [], unreachable: [], unusable: [] }),
      settings: {
        keeper,
        workflows: {
          ...workflowGate({ keeper, deployed, parts, log: vi.fn(), notifier, run: vi.fn() }, stored),
          states: () => Promise.resolve([]),
          runOnce: () => Promise.resolve("not_found"),
        },
        reconnect: () => Promise.resolve(),
        secrets: undefined,
      },
    },
    () => true,
  );
  /** One request. A stream is sent without a length, as a chunked upload is, unless `length` declares one. */
  return async (method: string, body?: string | ReadableStream, length?: number) => {
    const declared = length === undefined ? {} : { "content-length": String(length) };
    const headers = { host: "localhost:8080", "content-type": "application/json", ...declared };
    const stream = body instanceof ReadableStream && { duplex: "half" as const };
    const response = await heldResponse(
      method,
      "/settings",
      await app.request("/settings", { method, headers, ...(body !== undefined && { body }), ...stream }),
    );
    return [response.status, await response.json()] as const;
  };
}

/** `text` as a stream of 64 KiB chunks, with the number of chunks read from it so far. */
function chunks(text: string) {
  const bytes = new TextEncoder().encode(text);
  const read = { count: 0 };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const start = read.count++ * 65536;
        if (start >= bytes.length) {
          controller.close();
        } else {
          controller.enqueue(bytes.subarray(start, start + 65536));
        }
      },
      // Nothing is read ahead of the reader, so the count is what was asked for.
    },
    { highWaterMark: 0 },
  );
  return { stream, read, length: bytes.length };
}

const large = JSON.stringify({ version: 0, settings: { server: { onFailure: "x".repeat(1048576) } } });

test("a body that declares a length over 1 MiB is answered 413 limit before any of it is read", async () => {
  const ask = settingsApp();
  const body = chunks(large);
  expect(await ask("PUT", body.stream, body.length)).toEqual([413, { code: codes.limit }]);
  expect(body.read.count).toBe(0);
  expect(await ask("GET")).toMatchObject([200, { version: 0 }]);
});

test("a chunked body over 1 MiB is answered 413 limit once 1 MiB of it has been read", async () => {
  const ask = settingsApp();
  const body = chunks(large);
  expect(await ask("PUT", body.stream)).toEqual([413, { code: codes.limit }]);
  // Counted while reading: the chunk that passes 1 MiB is the last one read.
  expect(body.read.count).toBe(17);
  const workflow = {
    name: "n",
    task: "t",
    trigger: { source: "s" },
    input: { note: "x".repeat(1048000) },
    enabled: false,
  };
  const fits = JSON.stringify({ version: 0, settings: { workflows: [workflow] } });
  expect(await ask("PUT", fits)).toMatchObject([200, { version: 1 }]);
});

test("a store that cannot be read or written is answered 503 unavailable", async () => {
  const store = inMemoryKeyValueStore();
  const ask = settingsApp(store);
  const write = JSON.stringify({ version: 0, settings: {} });
  const set = vi.spyOn(store, "set").mockRejectedValueOnce(new Error("connection terminated"));
  expect(await ask("PUT", write)).toEqual([503, { code: codes.unavailable }]);
  expect(set).toHaveBeenCalledOnce();
  const empty = { version: 0, settings: { workflows: [], connections: {}, server: {} }, problems: [] };
  expect(await ask("GET")).toEqual([200, empty]);
  vi.spyOn(store, "get").mockRejectedValueOnce(new Error("connection terminated"));
  expect(await ask("GET")).toEqual([503, { code: codes.unavailable }]);
  vi.spyOn(store, "get").mockRejectedValueOnce(new Error("connection terminated"));
  expect(await ask("PUT", write)).toEqual([503, { code: codes.unavailable }]);
  expect(await ask("PUT", write)).toMatchObject([200, { version: 1 }]);
});

test("a write that sets secrets on a server that keeps none is refused as secrets_off and writes nothing", async () => {
  const ask = settingsApp();
  const auth = { header: "Authorization", secret: "tickets-token" };
  const connections = { "tickets-api": { driver: "http", baseUrl: "https://tickets.example.invalid", auth } };
  const secrets = { "tickets-token": "fake-value-1" };
  const off = { code: "secrets_off", message: "The secret store is off: set QUASIT_ENCRYPTION_KEY to keep secrets" };
  expect(await ask("PUT", JSON.stringify({ version: 0, settings: { connections }, secrets }))).toEqual([403, off]);
  expect(await ask("GET")).toMatchObject([200, { version: 0 }]);
  expect(await ask("PUT", JSON.stringify({ version: 0, settings: {}, secrets: {} }))).toMatchObject([
    200,
    { version: 1 },
  ]);
  expect(await ask("PUT", JSON.stringify({ version: 1, settings: {} }))).toMatchObject([200, { version: 2 }]);
});

test("of two writes on one version that set one secret, one applies, and the secret holds the winner's value", async () => {
  const keeper = settingsKeeper(inMemoryKeyValueStore());
  const secrets = await secretKeeper(inMemorySecretStore());
  const notifier = { send: vi.fn(), watch: vi.fn() };
  const connections = connectionGate(connectionHolder(secrets.lookup), vi.fn(), notifier);
  const parts = settingsParts(connections, serverGate({}, vi.fn(), vi.fn()));
  const deployed = () => Promise.resolve({ tasks: new Map(), mounts: [] });
  const host = { keeper, deployed, parts, log: vi.fn(), notifier, run: vi.fn(), secrets: secrets.store };
  const gate = workflowGate(host, { version: 0, settings: { workflows: [], connections: {}, server: {} } });
  const auth = { header: "Authorization", secret: "tickets-token" };
  const entry = { driver: "http", baseUrl: "https://tickets.example.invalid", auth };
  const settings = { workflows: [], connections: { "tickets-api": entry }, server: {} };
  const values = ["fake-value-1", "fake-value-2"];
  // Made in the same tick, so that writes that did not wait for each other would both read version 0.
  const written = await Promise.all(values.map(value => gate.write(0, settings, new Map([["tickets-token", value]]))));
  expect(written.filter(answer => answer === "conflict")).toHaveLength(1);
  const winner = written.findIndex(answer => typeof answer === "object" && "stored" in answer);
  expect(secrets.lookup("tickets-token")).toEqual({ value: values[winner] });
  expect((await keeper.read()).version).toBe(1);
});
