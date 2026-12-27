import { expect, test, vi } from "vitest";

import { apiServer, call } from "./api-workspace.js";
import { pasted, pastedKeys, refusal } from "./settings-keys.js";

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
const failureTask = "Expected a task name at /settings/server/onFailure";
const publisher = { name: "Ops", email: "ops@example.invalid" };
const named = "/settings/server/publisher/name";
const mailed = "/settings/server/publisher/email";
/** Server settings of a shape no rule allows, and the refusal of each. */
const serverShapes: [string, unknown, string][] = [
  ["limits that are a list", { server: { limits: [1] } }, "Expected an object at /settings/server/limits"],
  ["a limit that is text", { server: { limits: { maxTokens: "4000000" } } }, limit("maxTokens")],
  ["a fractional limit", { server: { limits: { timeoutMs: 1.5 } } }, limit("timeoutMs")],
  ["an unsafe limit", { server: { limits: { maxBytes: 9007199254740992 } } }, limit("maxBytes")],
  ["a null limit", { server: { limits: { maxDepth: null } } }, limit("maxDepth")],
  [
    "a null capture",
    { server: { captureConversation: null } },
    "Expected a boolean at /settings/server/captureConversation",
  ],
  ["fractional sessions", { server: { maxSessions: 1.5 } }, sessions],
  ["too many sessions", { server: { maxSessions: 2147483648 } }, sessions],
  ["a session cap that is text", { server: { maxSessions: "8" } }, sessions],
  ["a null session cap", { server: { maxSessions: null } }, sessions],
  ["a failure task that is a number", { server: { onFailure: 5 } }, failureTask],
  ["a failure task that is a list", { server: { onFailure: ["big"] } }, failureTask],
  ["a null failure task", { server: { onFailure: null } }, failureTask],
  [
    "a failure task with an empty part",
    { server: { onFailure: "ops//notify" } },
    "Invalid name at /settings/server/onFailure",
  ],
  ["a publisher that is text", { server: { publisher: "Quasit" } }, "Expected an object at /settings/server/publisher"],
  [
    "an unknown publisher key",
    { server: { publisher: { ...publisher, date: 1 } } },
    "Unknown field in /settings/server/publisher",
  ],
  ["a publisher with no name", { server: { publisher: { email: publisher.email } } }, "Expected text at " + named],
  ["a publisher with no email", { server: { publisher: { name: publisher.name } } }, "Expected text at " + mailed],
  ["a null publisher name", { server: { publisher: { ...publisher, name: null } } }, "Expected text at " + named],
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
  ["a document that is not an object", [], "Expected an object at /settings"],
  ["an unknown top-level key", { triggers: [] }, "Unknown field in /settings"],
  ["workflows that are not a list", { workflows: {} }, "Expected an array at /settings/workflows"],
  ["a workflow that is not an object", { workflows: [1] }, "Expected an object at /settings/workflows/0"],
  ["an unknown workflow key", at(0, { every: 5 }), "Unknown field in /settings/workflows/0"],
  ["an ID in upper case", at(0, { id: id.toUpperCase() }), "Expected a lower-case UUID at /settings/workflows/0/id"],
  ["an ID that is not a UUID", at(0, { id: "tickets" }), "Expected a lower-case UUID at /settings/workflows/0/id"],
  ["a null ID", at(0, { id: null }), "Expected a lower-case UUID at /settings/workflows/0/id"],
  [
    "a repeated ID",
    { workflows: [workflow({ id, name: "a" }), workflow({ id, name: "b" })] },
    "Duplicate workflow ID at /settings/workflows/1/id",
  ],
  ["no name", at(0, { name: undefined }), name],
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
  ["a folder that is a number", at(0, { folder: 5 }), folder(0)],
  ["a null folder", at(0, { folder: null }), folder(0)],
  [
    "a folder that is not well-formed Unicode",
    at(0, { folder: "support\ud800" }),
    "Expected well-formed Unicode text at /settings/workflows/0/folder",
  ],
  ["a task that is not a task name", at(1, { task: "support/../x" }), "Invalid name at /settings/workflows/1/task"],
  ["no task", at(0, { task: undefined }), "Expected nonempty text at /settings/workflows/0/task"],
  ["no trigger", at(0, { trigger: undefined }), "Expected an object at /settings/workflows/0/trigger"],
  [
    "a trigger with an ID",
    at(0, { trigger: { id: "a", source: "s" } }),
    "Unknown field in /settings/workflows/0/trigger",
  ],
  [
    "a trigger without a source",
    at(0, { trigger: {} }),
    "Expected nonempty text at /settings/workflows/0/trigger/source",
  ],
  [
    "a trigger polled every 0 seconds",
    at(0, { trigger: { source: "s", every: 0 } }),
    "Expected an integer from 1 to 2147483 at /settings/workflows/0/trigger/every",
  ],
  ["an input that is a list", at(0, { input: [] }), "Expected an object at /settings/workflows/0/input"],
  ["no enabled", at(0, { enabled: undefined }), "Expected a boolean at /settings/workflows/0/enabled"],
  ["an enabled that is text", at(0, { enabled: "yes" }), "Expected a boolean at /settings/workflows/0/enabled"],
  ["connections that are a list", { connections: [] }, "Expected an object at /settings/connections"],
  ["null connections", { connections: null }, "Expected an object at /settings/connections"],
  [
    "a connection name out of the alphabet",
    { connections: { "a.b": {} } },
    "Invalid connection name at /settings/connections",
  ],
  [
    "an unknown driver",
    { connections: { t: { driver: "smtp" } } },
    "Expected http or mcp at /settings/connections/t/driver",
  ],
  [
    "an unknown connection key",
    { connections: http({ token: 1 }) },
    "Unknown field in /settings/connections/tickets-api",
  ],
  [
    "a base URL with a query",
    { connections: http({ baseUrl: "https://tickets.internal.example/?a=1" }) },
    "Expected an http or https URL without credentials, query or fragment at /settings/connections/tickets-api/baseUrl",
  ],
  [
    "a secret named with a hyphen",
    { connections: secret("QUASIT_SECRET_TICKETS-TOKEN") },
    "Expected the name of an environment variable that starts with QUASIT_SECRET_ at /settings/connections/tickets-api/auth/secret",
  ],
  [
    "a connection that takes the name of the server's own tools",
    { connections: { kv: { driver: "http", baseUrl: "https://tickets.internal.example" } } },
    "Reserved for the server's own tools: the connection name at /settings/connections/kv",
  ],
  ["server settings that are a list", { server: [] }, "Expected an object at /settings/server"],
  ["an unknown server key", { server: { triggers: 1 } }, "Unknown field in /settings/server"],
  [
    "a negative limit",
    { server: { limits: { timeoutMs: -1 } } },
    "Expected a nonnegative safe integer at /settings/server/limits/timeoutMs",
  ],
  ["an unknown limit", { server: { limits: { every: 1 } } }, "Unknown field in /settings/server/limits"],
  [
    "a capture that is text",
    { server: { captureConversation: "yes" } },
    "Expected a boolean at /settings/server/captureConversation",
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
  ["a body that is not JSON", "{", "Expected an object at /"],
  ["a body that is a list", "[]", "Expected an object at /"],
  ["a body without a version", JSON.stringify({ settings: {} }), "Expected a nonnegative safe integer at /version"],
  [
    "a negative version",
    JSON.stringify({ version: -1, settings: {} }),
    "Expected a nonnegative safe integer at /version",
  ],
  [
    "a fractional version",
    JSON.stringify({ version: 0.5, settings: {} }),
    "Expected a nonnegative safe integer at /version",
  ],
  ["a body without settings", JSON.stringify({ version: 0 }), "Expected an object at /settings"],
  ["an unknown body key", JSON.stringify({ version: 0, settings: {}, force: true }), "Unknown field in /"],
])("refuses %s", async (_case, body, message) => {
  const { port } = await apiServer();
  const refused = await call(port, "PUT", "/settings", body);
  expect([refused.status, refused.json]).toEqual([400, { code: "invalid", message }]);
});

test.each([["that no name allows", "Bearer sk-live-51HxQqmKdD2Ta5ehUuhf7NpR4"]])(
  "a secret pasted where its variable's name belongs, in characters %s, is quoted in no answer or log line",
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

test.each(pastedKeys)(
  "a secret pasted as a key of %s is quoted in no answer or log line",
  async (_case, settings, rule, path) => {
    const { port, entries } = await apiServer();
    const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
    expect([refused.status, refused.json]).toEqual([
      400,
      { code: "invalid", message: refusal(rule, path, "/settings") },
    ]);
    expect(refused.text).not.toContain(pasted);
    expect(entries).toContainEqual(expect.objectContaining({ msg: "settings refused" }));
    expect(JSON.stringify(entries)).not.toContain(pasted);
  },
);

test("a secret pasted as a key of the body is quoted in no answer or log line", async () => {
  const { port, entries } = await apiServer();
  const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings: {}, [pasted]: 1 }));
  expect([refused.status, refused.json]).toEqual([400, { code: "invalid", message: "Unknown field in /" }]);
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

test("a secret named by a variable the server has but did not set aside for connections is refused", async () => {
  const marker = "made-up-cloud-credential-3d9f";
  const { port, entries } = await apiServer(undefined, undefined, { CLOUD_CREDENTIAL: marker });
  const before = await call(port, "GET", "/settings");
  const settings = { connections: secret("CLOUD_CREDENTIAL") };
  const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
  expect([refused.status, refused.json]).toEqual([
    400,
    {
      code: "invalid",
      message:
        "Expected the name of an environment variable that starts with QUASIT_SECRET_ at /settings/connections/tickets-api/auth/secret",
    },
  ]);
  const after = await call(port, "GET", "/settings");
  expect(after.json).toEqual(before.json);
  expect(after.json).toMatchObject({ version: 0 });
  for (const text of [refused.text, after.text, JSON.stringify(entries)]) expect(text).not.toContain(marker);
});

test("a secret's name with a space is refused at its own path, quoting neither the name nor the header", async () => {
  const { port, entries } = await apiServer();
  const settings = { connections: http({ auth: { header: "tok_a", secret: "QUASIT_SECRET_tok a" } }) };
  const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
  expect([refused.status, refused.json]).toEqual([
    400,
    {
      code: "invalid",
      message:
        "Expected the name of an environment variable that starts with QUASIT_SECRET_ at /settings/connections/tickets-api/auth/secret",
    },
  ]);
  for (const text of ["tok_a", "tok a"]) {
    expect(refused.text).not.toContain(text);
    expect(JSON.stringify(entries)).not.toContain(text);
  }
});

test("a secret whose valid name is not in capitals is accepted, as the drivers accept it", async () => {
  const { port } = await apiServer(undefined, undefined, { QUASIT_SECRET_tok_a: "made-up-value" });
  const settings = { connections: http({ auth: { header: "tok_a", secret: "QUASIT_SECRET_tok_a" } }) };
  const stored = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings }));
  expect(stored.status).toBe(200);
  expect(stored.json).toMatchObject({ version: 1, settings: { connections: settings.connections } });
});
