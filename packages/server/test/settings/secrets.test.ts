import { expect, test, vi } from "vitest";

import { codes, type JsonObject, type KeyValueStore, type SecretStore } from "@quasit/core";

import { serve } from "../../../driver-mcp/test/server.js";
import { apiServer, call } from "../support/api-workspace.js";

/** The key-value and secret stores of the server opened last, so that a test can make a write to either fail. */
const opened = vi.hoisted(() => ({
  keyValues: undefined as KeyValueStore | undefined,
  secrets: undefined as SecretStore | undefined,
}));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return {
    ...actual,
    inMemoryKeyValueStore: () => (opened.keyValues = actual.inMemoryKeyValueStore()),
    inMemorySecretStore: () => (opened.secrets = actual.inMemorySecretStore()),
  };
});

/** Make the next write to the store of the last server opened under `key` fail. */
function failNext(key: keyof typeof opened) {
  const store = opened[key];
  if (!store) {
    throw new Error("No store has been opened");
  }
  vi.spyOn(store, "set").mockRejectedValueOnce(new Error("connection terminated"));
}

// A run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const name = "tickets-token";
const oldValue = "fake-value-old";
const newValue = "fake-value-new";

/** A task named `task` that posts through the connection `connection` and returns the status it got. */
const poster = (task: string, connection: string) => ({
  [`tasks/${task}/task.yaml`]:
    "description: Post through a connection\ndriver: typescript\ninput: { type: object }\n" +
    `output: { type: object }\ntools:\n  - alias: tickets\n    target: ${connection}/request\n`,
  [`tasks/${task}/task.ts`]:
    "export default async (input, { tools }) => ({ status: (await tools.tickets({ method: 'POST', path: '/t' })).status });\n",
});

/** An HTTP connection to `origin` that sends the secret `secret`. */
const http = (origin: string, secret = name): JsonObject => ({
  driver: "http",
  baseUrl: origin,
  auth: { header: "Authorization", secret },
});

/** A server whose task `post` binds the connection `tickets-api`, which its settings do not hold yet, and a stub to reach. */
async function opening() {
  const stub = await serve((_, response) => response.writeHead(201).end());
  const serving = await apiServer({ ...poster("post", "tickets-api"), ...poster("backup", "tickets-backup") });
  const { port, server } = serving;
  const put = async (body: JsonObject) => call(port, "PUT", "/settings", JSON.stringify(body));
  const write = (version: number, connections: JsonObject, secrets?: JsonObject, workflows: JsonObject[] = []) =>
    put({ version, settings: { workflows, connections }, ...(secrets && { secrets }) });
  /** Run `task` and answer the Authorization header the stub received for it. */
  const sent = async (task = "post") => {
    await server.engine.invoke(task, {});
    return stub.received.at(-1)?.headers.authorization;
  };
  const version = async () => ((await call(port, "GET", "/settings")).json as { version: number }).version;
  const listed = async () => ((await call(port, "GET", "/secrets")).json as { secrets: { name: string }[] }).secrets;
  return { ...serving, stub, put, write, sent, version, listed };
}

/** Set `name` to `value` through `PUT /secrets`. */
const setSecret = async (port: number, value: string) => {
  expect((await call(port, "PUT", "/secrets/" + name, JSON.stringify({ value }))).status).toBe(204);
};

test("a new connection whose secret the write sets is stored, and its first run sends the value", async () => {
  const t = await opening();
  const written = await t.write(0, { "tickets-api": http(t.stub.origin) }, { [name]: newValue });
  expect([written.status, written.json]).toMatchObject([200, { version: 1, problems: [] }]);
  expect(written.text).not.toContain(newValue);
  expect((await t.listed()).map(secret => secret.name)).toEqual([name]);
  expect(await t.sent()).toBe(newValue);
  expect(t.entries).toContainEqual({ level: "info", msg: "settings stored", version: 1, secrets: 1 });
  expect(JSON.stringify(t.entries)).not.toContain(newValue);
});

test.each([
  ["no secrets", undefined],
  ["empty secrets", {}],
])("the same write with %s is refused, because the secret is not set", async (_, secrets) => {
  const t = await opening();
  const refused = await t.write(0, { "tickets-api": http(t.stub.origin) }, secrets);
  const path = "/settings/connections/tickets-api/auth/secret";
  const message = `Secret ${name} for connection tickets-api is not set at ${path}`;
  expect([refused.status, refused.json]).toEqual([400, { code: codes.invalid, message }]);
  expect(await t.version()).toBe(0);
});

test("a write on a stale version is a conflict that sets no secret", async () => {
  const t = await opening();
  await setSecret(t.port, oldValue);
  expect((await t.write(0, { "tickets-api": http(t.stub.origin) })).status).toBe(200);
  const stale = await t.write(0, { "tickets-api": http(t.stub.origin) }, { [name]: newValue });
  expect([stale.status, stale.json]).toEqual([409, { code: "conflict" }]);
  // A write that changes nothing builds each connection again whose secret answers otherwise than it did.
  expect((await t.write(1, { "tickets-api": http(t.stub.origin) })).status).toBe(200);
  expect(await t.sent()).toBe(oldValue);
});

test("a write refused by a rule over the tasks sets no secret", async () => {
  const t = await opening();
  await setSecret(t.port, oldValue);
  const connections = { "tickets-api": http(t.stub.origin) };
  expect((await t.write(0, connections)).status).toBe(200);
  const workflow = { name: "sweep", task: "missing", trigger: { source: "schedule", every: 3600 }, enabled: true };
  const refused = await t.write(1, connections, { [name]: newValue }, [workflow]);
  expect([refused.status, refused.json]).toMatchObject([400, { code: codes.invalid }]);
  expect(await t.version()).toBe(1);
  expect(await t.sent()).toBe(oldValue);
});

test("a secret that no connection of the document names is refused, quoting neither its name nor its value", async () => {
  const t = await opening();
  const value = "fake-value-unnamed-4b8e";
  const refused = await t.write(0, { "tickets-api": http(t.stub.origin) }, { [name]: value, "other-name-7d": value });
  const message = "Expected only secrets that a connection names at /secrets";
  expect([refused.status, refused.json]).toEqual([400, { code: codes.invalid, message }]);
  expect(await t.version()).toBe(0);
  expect(await t.listed()).toEqual([]);
  expect(refused.text + JSON.stringify(t.entries)).not.toMatch(/other-name|unnamed/);
});

const valueRule = 'body/secrets must match pattern "^[\\x21-\\x7e](?:[\\x20-\\x7e]*[\\x21-\\x7e])?$"';
const nameRule = 'body/secrets must match pattern "^[A-Za-z0-9_-]{1,64}$"';

test.each([
  ["a leading space", " fake-value-distinct-91c3"],
  ["a line break", "fake-value-distinct-91c3\r\nX-Injected: fake"],
])("a value with %s is refused, and neither the answer nor a log entry quotes it or its name", async (_, value) => {
  const t = await opening();
  const secret = "token-distinct-e2a7";
  const refused = await t.write(0, { "tickets-api": http(t.stub.origin, secret) }, { [secret]: value });
  expect([refused.status, refused.json]).toEqual([400, { code: codes.invalid, message: valueRule }]);
  expect(t.entries.filter(entry => entry.msg === "settings refused")).toEqual([
    { level: "error", msg: "settings refused", code: codes.invalid, reason: valueRule },
  ]);
  expect(refused.text + JSON.stringify(t.entries)).not.toMatch(/distinct/);
  expect(await t.listed()).toEqual([]);
});

test.each<[string, unknown, string]>([
  ["an array", [newValue], "body/secrets must be object"],
  ["a string", newValue, "body/secrets must be object"],
  ["null", null, "body/secrets must be object"],
  ["a value that is a number", { [name]: 7 }, "body/secrets must be string"],
  ["a name that breaks the rule", { "tickets.token": newValue }, nameRule],
])("secrets that are %s are refused", async (_, secrets, message) => {
  const t = await opening();
  const body = { version: 0, settings: { connections: { "tickets-api": http(t.stub.origin) } }, secrets };
  const refused = await t.put(body as JsonObject);
  expect([refused.status, refused.json]).toEqual([400, { code: codes.invalid, message }]);
  expect(await t.version()).toBe(0);
  expect(await t.listed()).toEqual([]);
});

test("a new value for a secret two unchanged connections name is sent by both after the answer", async () => {
  const t = await opening();
  await setSecret(t.port, oldValue);
  const connections = { "tickets-api": http(t.stub.origin), "tickets-backup": http(t.stub.origin) };
  expect((await t.write(0, connections)).status).toBe(200);
  expect([await t.sent("post"), await t.sent("backup")]).toEqual([oldValue, oldValue]);
  expect((await t.write(1, connections, { [name]: newValue })).status).toBe(200);
  expect([await t.sent("post"), await t.sent("backup")]).toEqual([newValue, newValue]);
});

test("a secret that cannot be stored is unavailable, and the document is not written", async () => {
  const t = await opening();
  failNext("secrets");
  const failed = await t.write(0, { "tickets-api": http(t.stub.origin) }, { [name]: newValue });
  expect([failed.status, failed.json]).toEqual([503, { code: codes.unavailable }]);
  expect(await t.version()).toBe(0);
  expect(await t.listed()).toEqual([]);
});

test("a document that cannot be stored after its secrets were is unavailable, and the secrets stay set", async () => {
  const t = await opening();
  await setSecret(t.port, oldValue);
  const connections = { "tickets-api": http(t.stub.origin) };
  expect((await t.write(0, connections)).status).toBe(200);
  failNext("keyValues");
  const failed = await t.write(1, connections, { [name]: newValue });
  expect([failed.status, failed.json]).toEqual([503, { code: codes.unavailable }]);
  expect(await t.version()).toBe(1);
  // The two stores share no transaction, so the stored connection is built with the secret that stayed set.
  expect(await t.sent()).toBe(newValue);
});
