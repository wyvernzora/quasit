import { Hono } from "hono";
import { expect, onTestFinished, test, vi } from "vitest";

import type { OverlaidSnapshot, OverlayCatalog } from "@quasit/catalog";
import { openServer } from "@quasit/server";

import { serveMcp, text } from "../../../../driver-mcp/test/mcp-server.js";
import { secret } from "../../../../driver-mcp/test/server.js";
import { commit, feed, git } from "../../../../../test/git-fixture.js";
import { checkMaxBytes } from "../../../src/check/route.js";
import { tasksRoute } from "../../../src/workspace/routes/tasks.js";
import { heldResponse } from "../../support/api-document.js";
import { apiServer, call } from "../../support/api-workspace.js";
import { repository, serveAt } from "../../support/ref-workspace.js";
import { connectionSettings, fakeInference, inference, put, settingsFile } from "../../support/server-workspace.js";

// A load of the workspace can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const manifest = (description: string, tools = "") =>
  `description: ${description}\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n${tools}`;
const code = "export default (input: object) => ({ ...input });\n";
/** A pinned value that must never reach the answer. */
const planted = "planted-pin-value-7d2a";

const route = manifest(
  "Route a ticket",
  "tools:\n" +
    `  - { alias: zeta, target: support/classify, with: { tone: ${planted}, channel: ${planted}-2 } }\n` +
    "  - { alias: archive, target: bundle/echo }\n",
);

/** A TypeScript task that binds, a prompt task and a mounted task, which tasks/ may bind. */
const files = {
  "tasks/support/route/task.yaml": route,
  "tasks/support/route/task.ts": code,
  "tasks/support/classify/task.yaml": inference("fake/any"),
  "tasks/support/classify/task.md": "Classify the message.\n",
  "mounts.yaml": "bundle:\n  path: vendor/bundle\n",
  "vendor/bundle/echo/task.yaml": manifest("Echo"),
  "vendor/bundle/echo/task.ts": code,
};

const listed = [
  { name: "bundle/echo", driver: "typescript", description: "Echo", unlisted: "mounted", tools: [] },
  {
    name: "support/classify",
    driver: "inference",
    description: "Fake inference",
    path: "tasks/support/classify",
    tools: [],
  },
  {
    name: "support/route",
    driver: "typescript",
    description: "Route a ticket",
    path: "tasks/support/route",
    tools: [
      { alias: "zeta", target: "support/classify", pinned: ["channel", "tone"] },
      { alias: "archive", target: "bundle/echo" },
    ],
  },
];

const mcp = (url: string) =>
  `policy:\n  driver: mcp\n  url: ${url}\n  auth: { header: Authorization, secret: token }\n`;

test("answers every task by name with its driver, its directory and its bindings, and no pinned value", async () => {
  const { port } = await apiServer(files);
  const got = await call(port, "GET", "/tasks");
  expect(got.status).toBe(200);
  expect(got.headers["cache-control"]).toBe("no-store");
  expect(got.json).toEqual({ tasks: listed, unloaded: [] });
  expect(got.text).not.toContain(planted);
});

test("asks no connection, as a listing of the contracts does", async () => {
  const policy = await serveMcp([
    { definition: { name: "lookup", inputSchema: { type: "object" } }, call: () => text("") },
  ]);
  const settings = { [settingsFile]: connectionSettings(mcp(policy.url)) };
  const { port } = await apiServer({ ...files, ...settings }, undefined, { token: secret });
  const before = policy.received.length;
  expect((await call(port, "GET", "/tasks")).json).toEqual({ tasks: listed, unloaded: [] });
  expect(policy.received.length).toBe(before);
  // The fixture sees a listing: the contracts ask the connection for its tools.
  expect((await call(port, "GET", "/contracts")).status).toBe(200);
  expect(policy.received.length).toBeGreaterThan(before);
});

const broken = "description: Broken\n";
const missing = (path: string) => ({
  path,
  message: path + "/task.ts: Missing implementation for typescript",
});

test("names each directory whose task does not load, by path, with the message the files are refused with", async () => {
  const { port, workspace } = await apiServer({
    ...files,
    "tasks/broken/task.yaml": broken,
    "tasks/broken/b/task.yaml": manifest("Read before broken-b"),
    "tasks/broken-b/task.yaml": manifest("Listed before broken/b"),
  });
  const got = await call(port, "GET", "/tasks");
  const refused = await call(port, "GET", "/files");
  expect(refused.status).toBe(400);
  const { message } = refused.json as { message: string };
  expect(message).toMatch(/^tasks\/broken\/task\.yaml: /);
  const unloaded = [{ path: "tasks/broken", message }, missing("tasks/broken-b"), missing("tasks/broken/b")];
  expect([got.status, got.json]).toEqual([200, { tasks: listed, unloaded }]);
  expect(got.text).not.toContain(workspace);
});

test("refuses a workspace refused for anything but one directory's own task with the catalog's message", async () => {
  const { port } = await apiServer({ ...files, "mounts.yaml": "[]\n", "tasks/broken/task.yaml": broken });
  const got = await call(port, "GET", "/tasks");
  const message = expect.stringMatching(/^mounts\.yaml: /) as string;
  expect([got.status, got.json]).toEqual([400, { code: "invalid", message }]);
});

test("refuses a task name taken by the server's own tools as a whole, beside a directory whose task does not load", async () => {
  const taken = { "tasks/kv/echo/task.yaml": manifest("Taken"), "tasks/kv/echo/task.ts": code };
  const { port } = await apiServer({ ...files, ...taken, "tasks/broken/task.yaml": broken });
  const got = await call(port, "GET", "/tasks");
  const message = "tasks/kv/echo/task.yaml: The task name kv/echo is inside the namespace of the server's own tools";
  expect([got.status, got.json]).toEqual([400, { code: "invalid", message }]);
});

test("with --ref names the directories of a deployed commit that does not load", async () => {
  const { root, head } = await repository({ ...files, "tasks/broken/task.yaml": manifest("Broken") });
  const { port } = await serveAt(root, "main");
  const at = head.slice(0, 12) + ":tasks/broken/task.ts: Missing implementation for typescript";
  const unloaded = [{ path: "tasks/broken", message: at }];
  expect((await call(port, "GET", "/tasks")).json).toEqual({ tasks: listed, unloaded, commit: head });
});

test("names no commit on a working tree and reads it afresh for each request", async () => {
  const { port, workspace } = await apiServer(files);
  const first = (await call(port, "GET", "/tasks")).json;
  expect(first).toEqual({ tasks: listed, unloaded: [] });
  expect(first).not.toHaveProperty("commit");
  await put(workspace, { "tasks/added/task.yaml": manifest("Added"), "tasks/added/task.ts": code });
  const added = { name: "added", driver: "typescript", description: "Added", path: "tasks/added", tools: [] };
  expect((await call(port, "GET", "/tasks")).json).toEqual({ tasks: [added, ...listed], unloaded: [] });
});

test("with --ref answers the tasks of the deployed commit and names it, whatever the working tree holds", async () => {
  const { root, head } = await repository(files);
  const { port } = await serveAt(root, "main");
  await put(root, { "tasks/later/task.yaml": manifest("Later"), "tasks/later/task.ts": code });
  commit(root);
  await put(root, { "tasks/support/route/task.yaml": "description: [\n" });
  expect((await call(port, "GET", "/tasks")).json).toEqual({ tasks: listed, unloaded: [], commit: head });
});

test("gives a task in a directory named cases no path but that reason", async () => {
  const { port } = await apiServer({
    "tasks/cases/task.yaml": manifest("Cases"),
    "tasks/cases/task.ts": code,
    "tasks/a/cases/b/task.yaml": manifest("Below"),
    "tasks/a/cases/b/task.ts": code,
  });
  expect((await call(port, "GET", "/files")).json).toMatchObject({ files: {} });
  const cases = { name: "cases", driver: "typescript", description: "Cases", unlisted: "cases", tools: [] };
  const below = { name: "a/cases/b", driver: "typescript", description: "Below", unlisted: "cases", tools: [] };
  expect((await call(port, "GET", "/tasks")).json).toEqual({ tasks: [below, cases], unloaded: [] });
});

test("gives a task more than 32 directories below tasks/ no path but that its path is too long", async () => {
  const deep = Array.from({ length: 33 }, (_, index) => "d" + String(index)).join("/");
  const { port } = await apiServer({ [`tasks/${deep}/task.yaml`]: manifest("Deep"), [`tasks/${deep}/task.ts`]: code });
  expect((await call(port, "GET", "/files")).json).toMatchObject({ files: {} });
  const task = { name: deep, driver: "typescript", description: "Deep", unlisted: "long", tools: [] };
  expect((await call(port, "GET", "/tasks")).json).toEqual({ tasks: [task], unloaded: [] });
});

test("gives a task whose manifest path has too many bytes for an overlay no path but that reason, though its implementation is listed", async () => {
  // 1,009 bytes of directories: the manifest's path is 1,025 bytes and the implementation's 1,023. No working tree
  // holds such a path on every machine, so the task is written into a commit only.
  const directory = ["a".repeat(252), "b".repeat(252), "c".repeat(252), "d".repeat(250)].join("/");
  const { root } = await repository(files);
  for (const [file, text] of Object.entries({ "task.yaml": manifest("Long"), "task.ts": code })) {
    const blob = feed(root, text, "hash-object", "-w", "--stdin");
    git(root, "update-index", "--add", "--cacheinfo", `100644,${blob},tasks/${directory}/${file}`);
  }
  git(root, "commit", "-q", "-m", "Add a long task");
  const head = git(root, "rev-parse", "HEAD");
  const { port } = await serveAt(root, "main");
  const long = { name: directory, driver: "typescript", description: "Long", unlisted: "long", tools: [] };
  expect((await call(port, "GET", "/tasks")).json).toEqual({ tasks: [long, ...listed], unloaded: [], commit: head });
  const listing = (await call(port, "GET", "/files")).json as { files: Record<string, unknown> };
  expect(Object.keys(listing.files)).toContain(`tasks/${directory}/task.ts`);
  expect(Object.keys(listing.files)).not.toContain(`tasks/${directory}/task.yaml`);
});

const named = (directory: string, name: string) => ({
  [`${directory}/task.yaml`]: `name: ${name}\n` + manifest(name),
  [`${directory}/task.ts`]: code,
});
const task = (name: string, where: { path: string } | { unlisted: string }) => ({
  name,
  driver: "typescript",
  description: name,
  ...where,
  tools: [],
});
const deep = "tasks/" + Array.from({ length: 33 }, (_, index) => "d" + String(index)).join("/");

test.each([
  ["tasks/a named b", named("tasks/a", "b"), [task("b", { path: "tasks/a" })]],
  [
    "tasks/a named b and tasks/b named a",
    { ...named("tasks/a", "b"), ...named("tasks/b", "a") },
    [task("a", { path: "tasks/b" }), task("b", { path: "tasks/a" })],
  ],
  ["tasks/x named a/cases", named("tasks/x", "a/cases"), [task("a/cases", { path: "tasks/x" })]],
  ["tasks/a/cases/b named plain", named("tasks/a/cases/b", "plain"), [task("plain", { unlisted: "cases" })]],
  ["33 directories deep named short", named(deep, "short"), [task("short", { unlisted: "long" })]],
])("places a task by its directory, not by the name its manifest gives: %s", async (_, workspace, tasks) => {
  const { port } = await apiServer(workspace);
  expect((await call(port, "GET", "/tasks")).json).toEqual({ tasks, unloaded: [] });
});

test("answers a read that passes its deadline 504 timeout, and a later request as the read finds it", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const reading = Promise.withResolvers<undefined>();
  const echo = { manifest: { driver: "typescript", description: "Echo" } };
  const loaded = { tasks: new Map([["echo", echo]]), directories: new Map([["echo", "tasks/echo"]]), mounts: [] };
  const overlaid = vi
    .fn<OverlayCatalog["overlaid"]>()
    .mockImplementationOnce(() => {
      reading.resolve(undefined);
      return new Promise(() => undefined);
    })
    .mockResolvedValue(loaded as unknown as OverlaidSnapshot);
  const app = new Hono();
  tasksRoute(app, { overlaid, overlays: false, timeoutMs: 5000 });
  const answered = Promise.resolve(app.request("/tasks")).then(response => heldResponse("GET", "/tasks", response));
  await reading.promise;
  await vi.advanceTimersByTimeAsync(4999);
  let settled = false;
  void answered.then(() => (settled = true));
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toBe(true);
  const late = await answered;
  expect([late.status, await late.json()]).toEqual([504, { code: "timeout" }]);
  const later = await heldResponse("GET", "/tasks", await app.request("/tasks"));
  const tasks = [{ name: "echo", driver: "typescript", description: "Echo", path: "tasks/echo", tools: [] }];
  expect([later.status, await later.json()]).toEqual([200, { tasks, unloaded: [] }]);
});

test("takes no other method", async () => {
  const { port } = await apiServer(files);
  const got = await call(port, "PUT", "/tasks", "{}");
  const refused = { code: "method_not_allowed" };
  expect([got.status, got.headers.allow, got.json]).toEqual([405, "GET, HEAD, POST", refused]);
});

/** `POST /tasks` with `body`, as JSON unless it is a string. */
const listing = (port: number, body: unknown) =>
  call(port, "POST", "/tasks", typeof body === "string" ? body : JSON.stringify(body));

const added = (description: string, tools = "") => ({
  "tasks/support/added/task.yaml": manifest(description, tools),
  "tasks/support/added/task.ts": code,
});

test("an empty body answers exactly what GET /tasks answers, with or without --overlays", async () => {
  for (const settings of [{}, { overlays: true }]) {
    const { port } = await apiServer(files, undefined, {}, settings);
    const got = await listing(port, {});
    expect([got.status, got.json]).toEqual([200, { tasks: listed, unloaded: [] }]);
    expect(got.json).toEqual((await call(port, "GET", "/tasks")).json);
  }
});

test("lists a task the overlay adds with its path and bindings, and no pinned value", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const tools = `tools:\n  - { alias: route, target: support/route, with: { b: ${planted}, a: ${planted} } }\n`;
  const got = await listing(port, { overlay: added("Added", tools) });
  const task = {
    name: "support/added",
    driver: "typescript",
    description: "Added",
    path: "tasks/support/added",
    tools: [{ alias: "route", target: "support/route", pinned: ["a", "b"] }],
  };
  expect([got.status, got.json]).toEqual([200, { tasks: [listed[0], task, ...listed.slice(1)], unloaded: [] }]);
  expect(got.text).not.toContain(planted);
});

test("drops a task whose files the overlay deletes", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const overlay = { "tasks/support/route/task.yaml": null, "tasks/support/route/task.ts": null };
  const got = await listing(port, { overlay });
  expect([got.status, got.json]).toEqual([200, { tasks: listed.slice(0, 2), unloaded: [] }]);
});

test("shows the overlay's description and bindings, while GET /tasks still answers the workspace as it is", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const changed = manifest("Route it", "tools:\n  - { alias: echo, target: bundle/echo, with: { loud: true } }\n");
  const got = await listing(port, { overlay: { "tasks/support/route/task.yaml": changed } });
  const route = {
    ...listed[2],
    description: "Route it",
    tools: [{ alias: "echo", target: "bundle/echo", pinned: ["loud"] }],
  };
  expect([got.status, got.json]).toEqual([200, { tasks: [...listed.slice(0, 2), route], unloaded: [] }]);
  expect((await call(port, "GET", "/tasks")).json).toEqual({ tasks: listed, unloaded: [] });
});

test("accepts a saved case beside a task and lists the tasks as without it", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const saved = { "tasks/support/route/cases/first.json": JSON.stringify({ input: {} }) };
  const got = await listing(port, { overlay: saved });
  expect([got.status, got.json]).toEqual([200, { tasks: listed, unloaded: [] }]);
});

test("without --overlays a body with an overlay is refused 403 before the overlay is read", async () => {
  const { port } = await apiServer(files);
  for (const overlay of [added("Added"), { "../escape": "x" }, 1]) {
    const got = await listing(port, { overlay });
    expect([got.status, got.json]).toEqual([403, { code: "overlays_off" }]);
  }
});

test("answers an overlay the catalog refuses 400 with the catalog's message", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const got = await listing(port, { overlay: { "../escape": "x" } });
  expect(got.status).toBe(400);
  expect(got.json).toEqual({ code: "invalid", message: expect.stringContaining("../escape") as string });
});

test("names the directories whose task does not load under the overlay, while GET /tasks still names none", async () => {
  const { port, workspace } = await apiServer(files, undefined, {}, { overlays: true });
  const overlay = { "tasks/added/task.yaml": manifest("Added"), "tasks/support/route/task.ts": null };
  const got = await listing(port, { overlay });
  const unloaded = [missing("tasks/added"), missing("tasks/support/route")];
  expect([got.status, got.json]).toEqual([200, { tasks: listed.slice(0, 2), unloaded }]);
  expect(got.text).not.toContain(workspace);
  expect((await call(port, "GET", "/tasks")).json).toEqual({ tasks: listed, unloaded: [] });
});

test("answers a workspace the overlay leaves refused as a whole 400 with the catalog's message", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const overlay = { "tasks/broken/task.yaml": broken, "tasks/nowhere/cases/one.json": '{ "input": {} }' };
  const got = await listing(port, { overlay });
  const message = expect.stringMatching(/^tasks\/nowhere\/cases\/one\.json: A case must lie beside/) as string;
  expect([got.status, got.json]).toEqual([400, { code: "invalid", message }]);
});

test("refuses a body that is not an object of overlay alone 400 invalid with the rule it breaks", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  for (const [body, message] of [
    ["", "must have required property 'body'"],
    [[], "body must be object"],
    ["not json", "body must be object"],
    [{ task: "support/route" }, "body must NOT have additional properties"],
    [{ overlay: {}, task: "support/route" }, "body must NOT have additional properties"],
    [{ overlay: 1 }, "body/overlay must be object"],
    [{ overlay: { "tasks/planted/task.ts": 1 } }, "body/overlay must be string,null"],
  ]) {
    const got = await listing(port, body);
    expect([body, got.status, got.json]).toEqual([body, 400, { code: "invalid", message }]);
  }
});

test("without --overlays refuses a body with another key beside its overlay for its shape, not as overlays_off", async () => {
  const { port } = await apiServer(files);
  const got = await listing(port, { overlay: {}, task: "support/route" });
  const message = "body must NOT have additional properties";
  expect([got.status, got.json]).toEqual([400, { code: "invalid", message }]);
});

test("refuses a body over the ceiling POST /check reads 413 limit, and reads nothing", async () => {
  const overlaid = vi.fn<OverlayCatalog["overlaid"]>();
  const app = new Hono();
  tasksRoute(app, { overlaid, overlays: true });
  const headers = { "content-type": "application/json" };
  const sent = await app.request("/tasks", { method: "POST", headers, body: " ".repeat(checkMaxBytes + 1) });
  const got = await heldResponse("POST", "/tasks", sent);
  expect([got.status, await got.json()]).toEqual([413, { code: "limit" }]);
  expect(overlaid).not.toHaveBeenCalled();
});

test("with --ref lays the overlay over the deployed commit and names it", async () => {
  const { root, head } = await repository(files);
  const { driver } = fakeInference();
  const host = { workspace: root, ref: "main", memory: true, env: {}, apiPort: 0, overlays: true };
  const server = await openServer({ ...host, inference: () => Promise.resolve(driver) });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const port = server.apiPort ?? 0;
  await put(root, { "tasks/later/task.yaml": manifest("Later"), "tasks/later/task.ts": code });
  commit(root);
  const got = await listing(port, { overlay: added("Added") });
  const task = {
    name: "support/added",
    driver: "typescript",
    description: "Added",
    path: "tasks/support/added",
    tools: [],
  };
  expect([got.status, got.json]).toEqual([
    200,
    { tasks: [listed[0], task, ...listed.slice(1)], unloaded: [], commit: head },
  ]);
});
