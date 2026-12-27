import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { codes, type JsonObject, type KeyValueStore, RunError } from "@quasit/core";
import { openServer } from "@quasit/server";

import { serveMcp, text } from "../../driver-mcp/test/mcp-server.js";

import { apiServer, call } from "./api-workspace.js";
import { connections, idle } from "./connection-spy.js";
import { notices, notifying } from "./failure-workspace.js";
import { echo, fakeInference, put as writeFiles, serverWorkspace, settingsFile } from "./server-workspace.js";

vi.mock("@quasit/connections", async original =>
  (await import("./connection-spy.js")).spied(await original<typeof import("@quasit/connections")>()),
);

/** The key-value store of the server opened last, which keeps its settings, so a test can make a write fail. */
const kv = vi.hoisted(() => ({ store: undefined as KeyValueStore | undefined }));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return { ...actual, inMemoryKeyValueStore: () => (kv.store = actual.inMemoryKeyValueStore()) };
});

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** A made-up secret, which no answer, problem, log line or notice may hold. */
const secret = "made-up-secret-5c2e9a";

const manifest = (tools: string) =>
  `description: Test\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\ntools:\n${tools}`;
const binding = (alias: string, target: string) => `  - alias: ${alias}\n    target: ${target}\n`;

/** `check` looks a policy up, and `relay` waits on the policy server before it looks one up on the same session. */
const tasks = {
  "tasks/check/task.yaml": manifest(binding("lookup", "policy/lookup")),
  "tasks/check/task.ts":
    "export default async (input, { tools }) => ({ found: (await tools.lookup({})).content[0].text });\n",
  "tasks/relay/task.yaml": manifest(binding("wait", "policy/wait") + binding("lookup", "policy/lookup")),
  "tasks/relay/task.ts":
    "export default async (input, { tools }) => {\n  await tools.wait({});\n  return { found: (await tools.lookup({})).content[0].text };\n};\n",
};

/** An MCP policy server whose `wait` holds until `release`, and whose `lookup` answers with `answer`. */
async function policyServer(answer = "found") {
  const entered = Promise.withResolvers<undefined>();
  const gate = Promise.withResolvers<undefined>();
  const mcp = await serveMcp([
    {
      definition: { name: "wait", inputSchema: { type: "object" } },
      call: async () => {
        entered.resolve(undefined);
        await gate.promise;
        return text("waited");
      },
    },
    { definition: { name: "lookup", inputSchema: { type: "object" } }, call: () => text(answer) },
  ]);
  return {
    ...mcp,
    entered: entered.promise,
    release: () => {
      gate.resolve(undefined);
    },
  };
}

/** The `policy` connection to `url`, with its secret in `QUASIT_SECRET_TOKEN`. */
const policy = (url: string): JsonObject => ({
  driver: "mcp",
  url,
  auth: { header: "Authorization", secret: "QUASIT_SECRET_TOKEN" },
});

/** Store `connections` over `version` and answer the status and the body. */
async function put(port: number, version: number, connections: JsonObject) {
  const answer = await call(port, "PUT", "/settings", JSON.stringify({ version, settings: { connections } }));
  return { status: answer.status, json: answer.json as JsonObject, text: answer.text };
}

const failure = async (running: Promise<unknown>) => {
  const error: unknown = await running.catch((caught: unknown) => caught);
  if (!(error instanceof RunError)) throw new Error("Expected a failed run");
  return error;
};

test("a connection added through PUT /settings is called by the next run with no restart", async () => {
  const mcp = await policyServer();
  const { server, port, entries } = await apiServer({ ...echo, ...tasks }, undefined, { QUASIT_SECRET_TOKEN: secret });
  await failure(server.engine.invoke("check", {}));
  const stored = await put(port, 0, { policy: policy(mcp.url) });
  expect([stored.status, stored.json.problems]).toEqual([200, []]);
  await expect(server.engine.invoke("check", {})).resolves.toMatchObject({ output: { found: "found" } });
  expect(mcp.received.map(headers => headers.authorization)).toContain(secret);
  expect(stored.text + JSON.stringify(entries)).not.toContain(secret);
});

test.each(["changed", "removed"])(
  "a run in flight when its connection is %s finishes on the session it started with, which closes after it",
  async change => {
    const first = await policyServer("first");
    const second = await policyServer("second");
    const { server, port, workspace } = await apiServer({ ...echo, ...tasks }, undefined, {
      QUASIT_SECRET_TOKEN: secret,
    });
    expect((await put(port, 0, { policy: policy(first.url) })).status).toBe(200);
    const run = await server.engine.start("relay", {});
    await first.entered;
    const closed = connections.closed;
    // A deployed task that binds the connection would refuse its removal, and the run keeps the tasks it started with.
    for (const task of ["relay", "check"]) await rm(join(workspace, "tasks", task), { recursive: true });
    const next = change === "changed" ? { policy: policy(second.url) } : {};
    expect((await put(port, 1, next)).status).toBe(200);
    expect(connections.closed).toBe(closed);
    first.release();
    await expect(run.result).resolves.toMatchObject({ output: { found: "first" } });
    expect(first.sessions.size).toBe(1);
    await run.settled;
    await vi.waitFor(() => {
      expect(connections.closed).toBe(closed + 1);
    });
  },
);

test("an entry sent again with its keys reordered keeps its connection and its session", async () => {
  const mcp = await policyServer();
  const { server, port } = await apiServer({ ...echo, ...tasks }, undefined, { QUASIT_SECRET_TOKEN: secret });
  expect((await put(port, 0, { policy: policy(mcp.url) })).status).toBe(200);
  await server.engine.invoke("check", {});
  const [built, closed] = [connections.built, connections.closed];
  const reordered = { auth: { secret: "QUASIT_SECRET_TOKEN", header: "Authorization" }, url: mcp.url, driver: "mcp" };
  expect((await put(port, 1, { policy: reordered })).status).toBe(200);
  await server.engine.invoke("check", {});
  expect([connections.built, connections.closed, mcp.sessions.size]).toEqual([built, closed, 1]);
});

/** A workspace whose settings name the `policy` connection to `url`, with a failure task. */
async function brokenWorkspace(url: string) {
  const settings = JSON.stringify({ connections: { policy: policy(url) } });
  return serverWorkspace(notifying({ ...echo, ...tasks, [settingsFile]: settings }));
}

test("a connection whose variable is unset is broken: the server starts, lists it, reports it once and fails its runs as unavailable", async () => {
  const mcp = await policyServer();
  const workspace = await brokenWorkspace(mcp.url);
  const entries: JsonObject[] = [];
  const server = await openServer({
    workspace,
    memory: true,
    settings: join(workspace, settingsFile),
    env: { OTHER: secret },
    apiPort: 0,
    inference: () => Promise.resolve(fakeInference().driver),
    log: entry => entries.push(entry),
  });
  try {
    const port = server.apiPort ?? 0;
    await expect(server.engine.invoke("echo", { a: 1 })).resolves.toMatchObject({ output: { a: 1 } });
    const path = "/settings/connections/policy/auth/secret";
    const message = `Environment variable QUASIT_SECRET_TOKEN for connection policy is missing or empty at ${path}`;
    const got = await call(port, "GET", "/settings");
    expect((got.json as JsonObject).problems).toEqual([{ path, code: "secret_missing", message }]);
    const unavailable = await failure(server.engine.invoke("check", {}));
    expect(unavailable.code).toBe(codes.unavailable);
    expect((await server.engine.runs.read(unavailable.runId))?.events.at(-1)).toMatchObject({
      error: codes.unavailable,
    });
    const checked = await call(port, "POST", "/check", "{}");
    expect((checked.json as { diagnostics: JsonObject[] }).diagnostics).toContainEqual(
      expect.objectContaining({
        file: "tasks/check/task.yaml",
        code: codes.unavailable,
        message: "Tool source unavailable: policy",
      }),
    );
    // Sent back unchanged, the broken connection is stored and reported no more.
    const again = await put(port, 1, { policy: policy(mcp.url) });
    expect([again.status, again.json.problems]).toEqual([200, [{ path, code: "secret_missing", message }]]);
    await vi.waitFor(async () => {
      expect(await notices(server)).toEqual([{ event: "connection broken", name: "policy", code: "secret_missing" }]);
    });
    const broken = entries.filter(entry => entry.msg === "connection broken");
    expect(broken).toEqual([{ level: "error", msg: "connection broken", name: "policy", code: "secret_missing" }]);
    expect(mcp.received).toEqual([]);
    expect(got.text + checked.text + again.text + JSON.stringify(entries)).not.toContain(secret);
  } finally {
    await server.close({ graceMs: 0 });
  }
  const restarted = await openServer({
    workspace,
    memory: true,
    settings: join(workspace, settingsFile),
    env: { QUASIT_SECRET_TOKEN: secret },
    inference: () => Promise.resolve(fakeInference().driver),
  });
  try {
    await expect(restarted.engine.invoke("check", {})).resolves.toMatchObject({ output: { found: "found" } });
  } finally {
    await restarted.close({ graceMs: 0 });
  }
});

test.each([
  ["unset", {}, "is missing or empty"],
  ["not a header value", { QUASIT_SECRET_TOKEN: secret + "\n" }, "is not a valid header value"],
])("a new connection whose variable is %s is refused, quoting no value", async (_, env, rule) => {
  const mcp = await policyServer();
  const { port, entries } = await apiServer({ ...echo, ...tasks }, undefined, env);
  const refused = await put(port, 0, { policy: policy(mcp.url) });
  const message = `Environment variable QUASIT_SECRET_TOKEN for connection policy ${rule} at /settings/connections/policy/auth/secret`;
  expect([refused.status, refused.json]).toEqual([400, { code: codes.invalid, message }]);
  expect((await call(port, "GET", "/settings")).json).toMatchObject({ version: 0 });
  expect(refused.text + JSON.stringify(entries)).not.toContain(secret);
});

test.each([
  ["is refused", { ...idle, policy: policy("http://127.0.0.1:9/mcp") }, 400, false],
  ["the store fails to take", { ...idle }, 503, true],
])("a connection built only to check a write that %s is closed at shutdown", async (_, written, status, failing) => {
  const { server, port } = await apiServer({ ...echo, ...tasks });
  // Fails only the write, after its check has built the connection, so nothing applies the settings again.
  if (failing && kv.store) vi.spyOn(kv.store, "set").mockRejectedValueOnce(new Error("Store down"));
  const [built, closed] = [connections.built, connections.closed];
  expect((await put(port, 0, written)).status).toBe(status);
  await server.close({ graceMs: 1000 });
  expect([connections.built - built, connections.closed - closed]).toEqual([1, 1]);
});

test("a working tree that gains a task inside a connection's namespace still takes writes, which leave it broken or remove it", async () => {
  const { port, workspace } = await apiServer({ ...echo, [settingsFile]: JSON.stringify({ connections: idle }) });
  await writeFiles(workspace, {
    "tasks/api/echo/task.yaml": echo["tasks/echo/task.yaml"],
    "tasks/api/echo/task.ts": echo["tasks/echo/task.ts"],
  });
  const kept = await put(port, 1, { ...idle });
  const problem = { path: "/settings/connections/api", code: "taken_by_task" };
  expect([kept.status, kept.json.problems]).toMatchObject([200, [problem]]);
  const removed = await put(port, 2, {});
  expect([removed.status, removed.json.problems]).toEqual([200, []]);
});

const mounted = {
  "mounts.yaml": "bundle: { path: vendor/bundle }\n",
  "vendor/bundle/echo/task.yaml":
    "description: Echo\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n",
  "vendor/bundle/echo/task.ts": "export default (input: object) => input;\n",
};
const bundle = { bundle: { driver: "http", baseUrl: "http://127.0.0.1:9" } };

test("a connection named like a mount is refused when it is set, and is a problem at start-up", async () => {
  const { port } = await apiServer({ ...echo, ...mounted });
  const path = "/settings/connections/bundle";
  const message = "A deployed mount takes the name of the connection at " + path;
  expect(await put(port, 0, bundle)).toMatchObject({ status: 400, json: { code: codes.invalid, message } });
  const settings = JSON.stringify({ connections: bundle });
  const started = await apiServer({ ...echo, ...mounted, [settingsFile]: settings });
  const got = await call(started.port, "GET", "/settings");
  expect((got.json as JsonObject).problems).toEqual([{ path, code: "taken_by_mount", message }]);
  await expect(started.server.engine.invoke("bundle/echo", { a: 1 })).resolves.toMatchObject({ output: { a: 1 } });
});
