import { expect, test, vi } from "vitest";

import { apiServer, call } from "../support/api-workspace.js";

import { pasted, pastedKeys } from "./keys.js";

// Start-up can be slow on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const id = "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11";
const workflow = (extra: Record<string, unknown> = {}) => ({
  name: "tickets-quick",
  task: "support/sweep-tickets",
  trigger: { source: "schedule", every: 60 },
  enabled: true,
  ...extra,
});
const at = (index: number, extra: Record<string, unknown>) => ({
  workflows: [workflow({ name: "tickets-first" }), workflow(extra)].slice(index === 0 ? 1 : 0),
});
const http = (extra: Record<string, unknown> = {}) => ({
  "tickets-api": { driver: "http", baseUrl: "https://tickets.internal.example", ...extra },
});
const secret = (name: string) => http({ auth: { header: "Authorization", secret: name } });
const name =
  "Expected 1 to 100 characters, no control character and no white space at either end, at /settings/workflows/0/name";

const folder = (index: number) =>
  "Expected 1 to 8 parts joined by /, each a valid workflow name, at /settings/workflows/" + String(index) + "/folder";
const limit = (key: string) => "Expected a nonnegative safe integer at /settings/server/limits/" + key;
const sessions = "Expected an integer from 1 to 2147483647 at /settings/server/maxSessions";
const publisher = { name: "Ops", email: "ops@example.invalid" };
const named = "/settings/server/publisher/name";
const mailed = "/settings/server/publisher/email";
/** Server settings of a shape no rule allows, and the refusal of each. */
const serverShapes: [string, unknown, string][] = [
  ["limits that are a list", { server: { limits: [1] } }, "body/settings/server/limits must be object"],
  [
    "a limit that is text",
    { server: { limits: { maxTokens: "4000000" } } },
    "body/settings/server/limits/maxTokens must be integer",
  ],
  [
    "a fractional limit",
    { server: { limits: { timeoutMs: 1.5 } } },
    "body/settings/server/limits/timeoutMs must be integer",
  ],
  ["an unsafe limit", { server: { limits: { maxBytes: 9007199254740992 } } }, limit("maxBytes")],
  ["a null limit", { server: { limits: { maxDepth: null } } }, "body/settings/server/limits/maxDepth must be integer"],
  [
    "a null capture",
    { server: { captureConversation: null } },
    "body/settings/server/captureConversation must be boolean",
  ],
  ["fractional sessions", { server: { maxSessions: 1.5 } }, "body/settings/server/maxSessions must be integer"],
  ["too many sessions", { server: { maxSessions: 2147483648 } }, sessions],
  ["a session cap that is text", { server: { maxSessions: "8" } }, "body/settings/server/maxSessions must be integer"],
  ["a null session cap", { server: { maxSessions: null } }, "body/settings/server/maxSessions must be integer"],
  ["a failure task that is a number", { server: { onFailure: 5 } }, "body/settings/server/onFailure must be string"],
  [
    "a failure task that is a list",
    { server: { onFailure: ["big"] } },
    "body/settings/server/onFailure must be string",
  ],
  ["a null failure task", { server: { onFailure: null } }, "body/settings/server/onFailure must be string"],
  [
    "a failure task with an empty part",
    { server: { onFailure: "ops//notify" } },
    "Invalid name at /settings/server/onFailure",
  ],
  ["a publisher that is text", { server: { publisher: "Quasit" } }, "body/settings/server/publisher must be object"],
  [
    "an unknown publisher key",
    { server: { publisher: { ...publisher, date: 1 } } },
    "body/settings/server/publisher must NOT have additional properties",
  ],
  [
    "a publisher with no name",
    { server: { publisher: { email: publisher.email } } },
    "body/settings/server/publisher must have required property 'name'",
  ],
  [
    "a publisher with no email",
    { server: { publisher: { name: publisher.name } } },
    "body/settings/server/publisher must have required property 'email'",
  ],
  [
    "a null publisher name",
    { server: { publisher: { ...publisher, name: null } } },
    "body/settings/server/publisher/name must be string",
  ],
  ["an empty publisher email", { server: { publisher: { ...publisher, email: "" } } }, "Expected text at " + mailed],
  [
    "a publisher name that forges a header",
    { server: { publisher: { ...publisher, name: "Ops <ops@example.invalid>" } } },
    "Expected no control character, < or > at " + named,
  ],
  [
    "a publisher email that git would trim",
    { server: { publisher: { ...publisher, email: "ops@example.invalid." } } },
    "Expected no white space or . , : ; \" \\ ' at either end, which some versions of git drop at " + mailed,
  ],
  [
    "a publisher name that is not well-formed Unicode",
    { server: { publisher: { ...publisher, name: "Ops\ud800" } } },
    "Expected well-formed Unicode text with no noncharacter at " + named,
  ],
];

test.each<[string, unknown, string]>([
  ["a document that is not an object", [], "body/settings must be object"],
  ["an unknown top-level key", { triggers: [] }, "body/settings must NOT have additional properties"],
  ["workflows that are not a list", { workflows: {} }, "body/settings/workflows must be array"],
  ["a workflow that is not an object", { workflows: [1] }, "body/settings/workflows/0 must be object"],
  ["an unknown workflow key", at(0, { every: 5 }), "body/settings/workflows/0 must NOT have additional properties"],
  ["an ID in upper case", at(0, { id: id.toUpperCase() }), "Expected a lower-case UUID at /settings/workflows/0/id"],
  ["an ID that is not a UUID", at(0, { id: "tickets" }), "Expected a lower-case UUID at /settings/workflows/0/id"],
  ["a null ID", at(0, { id: null }), "body/settings/workflows/0/id must be string"],
  [
    "a repeated ID",
    { workflows: [workflow({ id, name: "a" }), workflow({ id, name: "b" })] },
    "Duplicate workflow ID at /settings/workflows/1/id",
  ],
  ["no name", at(0, { name: undefined }), "body/settings/workflows/0 must have required property 'name'"],
  ["an empty name", at(0, { name: "" }), name],
  ["a name of 101 characters", at(0, { name: "n".repeat(101) }), name],
  ["a name with a control character", at(0, { name: "tickets\u0007" }), name],
  ["a name with white space in front", at(0, { name: " tickets" }), name],
  ["a name with white space behind", at(0, { name: "tickets " }), name],
  [
    "a name that is not well-formed Unicode",
    at(0, { name: "tickets\ud800" }),
    "Expected well-formed Unicode text at /settings/workflows/0/name",
  ],
  ["a repeated name", { workflows: [workflow(), workflow()] }, "Duplicate workflow name at /settings/workflows/1/name"],
  [
    "a repeated name in another folder",
    { workflows: [workflow({ folder: "a" }), workflow({ folder: "b" })] },
    "Duplicate workflow name at /settings/workflows/1/name",
  ],
  ["an empty folder", at(1, { folder: "" }), folder(1)],
  ["a folder of nine parts", at(0, { folder: "a/b/c/d/e/f/g/h/i" }), folder(0)],
  ["a folder with an empty part", at(0, { folder: "support//tickets" }), folder(0)],
  ["a folder with a leading /", at(0, { folder: "/support" }), folder(0)],
  ["a folder with a trailing /", at(0, { folder: "support/" }), folder(0)],
  ["a folder part with white space in front", at(0, { folder: "support/ tickets" }), folder(0)],
  ["a folder part with white space behind", at(0, { folder: "support /tickets" }), folder(0)],
  ["a folder part of 101 characters", at(0, { folder: "support/" + "n".repeat(101) }), folder(0)],
  ["a folder with a control character", at(0, { folder: "support/tick\u0007ets" }), folder(0)],
  ["a folder that is a number", at(0, { folder: 5 }), "body/settings/workflows/0/folder must be string"],
  ["a null folder", at(0, { folder: null }), "body/settings/workflows/0/folder must be string"],
  [
    "a folder that is not well-formed Unicode",
    at(0, { folder: "support\ud800" }),
    "Expected well-formed Unicode text at /settings/workflows/0/folder",
  ],
  ["a task that is not a task name", at(1, { task: "support/../x" }), "Invalid name at /settings/workflows/1/task"],
  ["no task", at(0, { task: undefined }), "body/settings/workflows/0 must have required property 'task'"],
  ["no trigger", at(0, { trigger: undefined }), "body/settings/workflows/0 must have required property 'trigger'"],
  [
    "a trigger with an ID",
    at(0, { trigger: { id: "a", source: "s" } }),
    "body/settings/workflows/0/trigger must NOT have additional properties",
  ],
  [
    "a trigger without a source",
    at(0, { trigger: {} }),
    "body/settings/workflows/0/trigger must have required property 'source'",
  ],
  [
    "a trigger polled every 0 seconds",
    at(0, { trigger: { source: "s", every: 0 } }),
    "Expected an integer from 1 to 2147483 at /settings/workflows/0/trigger/every",
  ],
  ["an input that is a list", at(0, { input: [] }), "body/settings/workflows/0/input must be object"],
  ["no enabled", at(0, { enabled: undefined }), "body/settings/workflows/0 must have required property 'enabled'"],
  ["an enabled that is text", at(0, { enabled: "yes" }), "body/settings/workflows/0/enabled must be boolean"],
  ["connections that are a list", { connections: [] }, "body/settings/connections must be object"],
  ["null connections", { connections: null }, "body/settings/connections must be object"],
  [
    "a connection name out of the alphabet",
    { connections: { "a.b": { driver: "http", baseUrl: "https://tickets.internal.example" } } },
    "Invalid connection name at /settings/connections",
  ],
  [
    "an unknown driver",
    { connections: { t: { driver: "smtp" } } },
    'body/settings/connections value of tag "driver" must be in oneOf',
  ],
  [
    "an unknown connection key",
    { connections: http({ token: 1 }) },
    "body/settings/connections must NOT have additional properties",
  ],
  [
    "a base URL with a query",
    { connections: http({ baseUrl: "https://tickets.internal.example/?a=1" }) },
    "Expected an http or https URL without credentials, query or fragment at /settings/connections/tickets-api/baseUrl",
  ],
  [
    "a secret named with a dot",
    { connections: secret("tickets.token") },
    "Expected a secret name of 1 to 64 of A-Z a-z 0-9 _ - at /settings/connections/tickets-api/auth/secret",
  ],
  [
    "a connection that takes the name of the server's own tools",
    { connections: { kv: { driver: "http", baseUrl: "https://tickets.internal.example" } } },
    "Reserved for the server's own tools: the connection name at /settings/connections/kv",
  ],
  ["server settings that are a list", { server: [] }, "body/settings/server must be object"],
  ["an unknown server key", { server: { triggers: 1 } }, "body/settings/server must NOT have additional properties"],
  ["a negative limit", { server: { limits: { timeoutMs: -1 } } }, "body/settings/server/limits/timeoutMs must be >= 0"],
  [
    "an unknown limit",
    { server: { limits: { every: 1 } } },
    "body/settings/server/limits must NOT have additional properties",
  ],
  [
    "a capture that is text",
    { server: { captureConversation: "yes" } },
    "body/settings/server/captureConversation must be boolean",
  ],
  [
    "a failure task that is not a task name",
    { server: { onFailure: "support/../x" } },
    "Invalid name at /settings/server/onFailure",
  ],
  [
    "no sessions",
    { server: { maxSessions: 0 } },
    "Expected an integer from 1 to 2147483647 at /settings/server/maxSessions",
  ],
  ...serverShapes,
])("refuses %s, naming its path, and keeps what was stored", async (_case, settings, message) => {
  const { port, entries } = await apiServer();
  const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
  expect([refused.status, refused.json]).toEqual([400, { code: "invalid", message }]);
  expect(entries).toContainEqual({ level: "error", msg: "settings refused", code: "invalid", reason: message });
  expect((await call(port, "GET", "/settings")).json).toMatchObject({ version: 0 });
});

test.each<[string, string, string]>([
  ["a body that is not JSON", "{", "body must be object"],
  ["a body that is a list", "[]", "body must be object"],
  ["a body without a version", JSON.stringify({ settings: {} }), "body must have required property 'version'"],
  ["a negative version", JSON.stringify({ version: -1, settings: {} }), "body/version must be >= 0"],
  ["a fractional version", JSON.stringify({ version: 0.5, settings: {} }), "body/version must be integer"],
  ["a body without settings", JSON.stringify({ version: 0 }), "body must have required property 'settings'"],
  [
    "an unknown body key",
    JSON.stringify({ version: 0, settings: {}, force: true }),
    "body must NOT have additional properties",
  ],
])("refuses %s", async (_case, body, message) => {
  const { port } = await apiServer();
  const refused = await call(port, "PUT", "/settings", body);
  expect([refused.status, refused.json]).toEqual([400, { code: "invalid", message }]);
});

test.each([["that no name allows", "Bearer sk-live-51HxQqmKdD2Ta5ehUuhf7NpR4"]])(
  "a secret pasted where its name belongs, in characters %s, is quoted in no answer or log line",
  async (_case, value) => {
    const { port, entries } = await apiServer();
    const settings = {
      connections: {
        "tickets-api": {
          driver: "http",
          baseUrl: "https://tickets.internal.example",
          auth: { header: "Authorization", secret: value },
        },
      },
    };
    const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
    expect(refused.status).toBe(400);
    expect(refused.text).toContain("/settings/connections/tickets-api/auth/secret");
    expect(refused.text).not.toContain(value.slice(-12));
    expect(entries).toContainEqual(expect.objectContaining({ msg: "settings refused" }));
    expect(JSON.stringify(entries)).not.toContain(value.slice(-12));
  },
);

/**
 * How a write of each document of `pastedKeys` is refused: by the API document's check, whose path stops before a key
 * it does not declare, or for a connection's name by the settings code, which names the object that holds it.
 */
const pastedRefusals: Readonly<Record<string, string>> = {
  "the document": "body/settings must NOT have additional properties",
  "a workflow": "body/settings/workflows/0 must NOT have additional properties",
  "a trigger": "body/settings/workflows/0/trigger must NOT have additional properties",
  "an HTTP connection": "body/settings/connections must NOT have additional properties",
  "an MCP connection": "body/settings/connections must NOT have additional properties",
  "a connection's auth": "body/settings/connections must NOT have additional properties",
  "the connections, as a name": "Invalid connection name at /settings/connections",
  "the server settings": "body/settings/server must NOT have additional properties",
  "the server limits": "body/settings/server/limits must NOT have additional properties",
};

test.each(pastedKeys)("a secret pasted as a key of %s is quoted in no answer or log line", async (kind, settings) => {
  const { port, entries } = await apiServer();
  const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
  expect([refused.status, refused.json]).toEqual([400, { code: "invalid", message: pastedRefusals[kind] }]);
  expect(refused.text).not.toContain(pasted);
  expect(entries).toContainEqual(expect.objectContaining({ msg: "settings refused" }));
  expect(JSON.stringify(entries)).not.toContain(pasted);
});

test("a secret pasted as a key of the body is quoted in no answer or log line", async () => {
  const { port, entries } = await apiServer();
  const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings: {}, [pasted]: 1 }));
  expect([refused.status, refused.json]).toEqual([
    400,
    { code: "invalid", message: "body must NOT have additional properties" },
  ]);
  expect(JSON.stringify(entries)).not.toContain(pasted);
  expect(entries).toContainEqual(expect.objectContaining({ msg: "settings refused" }));
});

test("a number out of JSON's range is refused, and nothing is stored", async () => {
  const { port } = await apiServer();
  const body = `{"version":0,"settings":{"workflows":[{"name":"tickets-quick","task":"support/sweep-tickets",
    "trigger":{"source":"schedule","every":60},"input":{"limit":1e400},"enabled":true}]}}`;
  const refused = await call(port, "PUT", "/settings", body);
  expect([refused.status, refused.json]).toEqual([
    400,
    { code: "invalid", message: "Expected only finite numbers in /settings" },
  ]);
  expect((await call(port, "GET", "/settings")).json).toMatchObject({ version: 0 });
});

test("a secret's name with a space is refused at its own path, quoting neither the name nor the header", async () => {
  const { port, entries } = await apiServer();
  const settings = { connections: http({ auth: { header: "tok_a", secret: "tok a" } }) };
  const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
  expect([refused.status, refused.json]).toEqual([
    400,
    {
      code: "invalid",
      message: "Expected a secret name of 1 to 64 of A-Z a-z 0-9 _ - at /settings/connections/tickets-api/auth/secret",
    },
  ]);
  for (const text of ["tok_a", "tok a"]) {
    expect(refused.text).not.toContain(text);
    expect(JSON.stringify(entries)).not.toContain(text);
  }
});

test("a secret whose valid name is not in capitals is accepted, as the drivers accept it", async () => {
  const { port } = await apiServer(undefined, undefined, { tok_a: "made-up-value" });
  const settings = { connections: http({ auth: { header: "tok_a", secret: "tok_a" } }) };
  const stored = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
  expect(stored.status).toBe(200);
  expect(stored.json).toMatchObject({ version: 1, settings: { connections: settings.connections } });
});

test("a bad entry is refused without repeating the name of the connection it is under", async () => {
  const { port, entries } = await apiServer();
  const marker = "conn-marker-5e1f";
  const settings = { connections: { [marker]: { driver: "http", baseUrl: 5 } } };
  const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
  expect([refused.status, refused.json]).toEqual([
    400,
    { code: "invalid", message: "body/settings/connections must be string" },
  ]);
  expect(refused.text + JSON.stringify(entries)).not.toContain("marker");
});
