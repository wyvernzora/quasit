import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";

import { apiServer, call } from "../support/api-workspace.js";
import { echo, inference } from "../support/server-workspace.js";

// A server opens a task worker only for a run, and none runs here, but start-up can still be slow on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const empty = { workflows: [], connections: {}, server: {} };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sentId = "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11";

/** A disabled workflow of the settings document, checked for its shape alone, with `extra` replacing or adding keys. */
const workflow = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  task: "support/sweep-tickets",
  trigger: { source: "schedule", with: { cron: "0 * * * *" } },
  input: { mode: "quick" },
  enabled: false,
  ...extra,
});

const put = (port: number, version: number, settings: unknown) =>
  call(port, "PUT", "/settings", JSON.stringify({ version, settings }));

test("a server that has stored no settings answers version 0 and the empty document", async () => {
  const { port } = await apiServer();
  const got = await call(port, "GET", "/settings");
  expect(got.status).toBe(200);
  expect(got.json).toEqual({ version: 0, settings: empty, problems: [] });
  expect(got.headers["cache-control"]).toBe("no-store");
});

test("a write gives a workflow without an ID a new one, keeps a sent ID and fills in the missing keys", async () => {
  const { port, entries } = await apiServer();
  const sent = { workflows: [workflow("tickets-quick", { id: sentId }), workflow("tickets-full")] };
  const stored = await put(port, 0, sent);
  expect(stored.status).toBe(200);
  const { version, settings, problems } = stored.json as {
    version: number;
    settings: typeof empty & { workflows: unknown[] };
    problems: unknown;
  };
  expect([version, problems]).toEqual([1, []]);
  const [kept, given] = settings.workflows as { id: string }[];
  expect(kept).toEqual({ id: sentId, ...workflow("tickets-quick") });
  expect(given?.id).toMatch(uuid);
  expect(given).toEqual({ id: given?.id, ...workflow("tickets-full") });
  expect(settings).toEqual({ workflows: [kept, given], connections: {}, server: {} });
  expect((await call(port, "GET", "/settings")).json).toEqual(stored.json);
  expect(entries).toContainEqual({ level: "info", msg: "settings stored", version: 1 });
});

test("each write that names the current version stores the next one", async () => {
  const { port } = await apiServer();
  const server = { limits: { timeoutMs: 3600000 }, captureConversation: true };
  expect((await put(port, 0, {})).json).toEqual({ version: 1, settings: empty, problems: [] });
  expect((await put(port, 1, { server })).json).toEqual({ version: 2, settings: { ...empty, server }, problems: [] });
  expect((await put(port, 2, {})).json).toEqual({ version: 3, settings: empty, problems: [] });
  expect((await call(port, "GET", "/settings")).json).toEqual({ version: 3, settings: empty, problems: [] });
});

test("a write that names a version other than the current one is a conflict and changes nothing", async () => {
  const { port } = await apiServer();
  const first = await put(port, 0, { workflows: [workflow("tickets-quick", { id: sentId })] });
  for (const version of [0, 2, 7]) {
    const stale = await put(port, version, {});
    expect(stale.status).toBe(409);
    expect(stale.json).toEqual({ code: "conflict" });
  }
  expect((await call(port, "GET", "/settings")).json).toEqual(first.json);
});

test("the route follows the API's conventions for methods, media types and hosts", async () => {
  const { port } = await apiServer();
  const posted = await call(port, "POST", "/settings", "{}");
  expect([posted.status, posted.headers.allow, posted.json]).toEqual([
    405,
    "GET, HEAD, PUT",
    { code: "method_not_allowed" },
  ]);
  const text = await call(port, "PUT", "/settings", JSON.stringify({ version: 0, settings: {} }), {
    "content-type": "text/plain",
  });
  expect([text.status, text.json]).toEqual([415, { code: "unsupported_media_type" }]);
  const foreign = await call(port, "GET", "/settings", undefined, { host: "example.com" });
  expect([foreign.status, foreign.json]).toEqual([403, { code: "forbidden" }]);
  const head = await call(port, "HEAD", "/settings");
  expect([head.status, head.text]).toEqual([200, ""]);
  expect((await call(port, "GET", "/settings")).json).toEqual({ version: 0, settings: empty, problems: [] });
});

test("a document of a few hundred kilobytes is stored and read back whole", async () => {
  const { port } = await apiServer();
  const workflows = Array.from({ length: 2000 }, (_, index) =>
    workflow("tickets-" + String(index), { input: { note: "n".repeat(100) } }),
  );
  const stored = await put(port, 0, { workflows });
  expect(stored.text.length).toBeGreaterThan(300_000);
  expect(stored.status).toBe(200);
  expect((await call(port, "GET", "/settings")).json).toEqual(stored.json);
});

test("a task cannot bind the namespace the settings are kept in", async () => {
  const files = {
    ...echo,
    "tasks/bound/task.yaml": inference(
      "fake/model",
      "tools:\n  - alias: list\n    target: kv/list\n    with: { namespace: quasit/settings }\n",
    ),
    "tasks/bound/task.md": "Go.\n",
  };
  const { server, port, fake } = await apiServer(files);
  await put(port, 0, { workflows: [workflow("tickets-quick")] });
  await expect(server.engine.invoke("bound", {})).rejects.toMatchObject({ code: codes.invalid });
  expect(fake.captured).toEqual([]);
});

test("a document nested 32 levels deep is stored and one nested 33 levels deep is refused", async () => {
  const { port } = await apiServer();
  /** The document, its workflow list, the workflow and its input are four levels, and each `x` one more. */
  const nested = (levels: number) => {
    let input: Record<string, unknown> = {};
    for (let i = 4; i < levels; i++) {
      input = { x: input };
    }
    return { workflows: [workflow("tickets-quick", { id: sentId, input })] };
  };
  expect((await put(port, 0, nested(32))).status).toBe(200);
  const refused = await put(port, 1, nested(33));
  expect([refused.status, refused.json]).toEqual([
    400,
    { code: "invalid", message: "Expected at most 32 levels of nesting in /settings" },
  ]);
  expect((await call(port, "GET", "/settings")).json).toMatchObject({ version: 1, settings: nested(32) });
});
