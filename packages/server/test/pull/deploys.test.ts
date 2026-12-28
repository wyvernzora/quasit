import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import type { Json, KeyValueStore } from "@quasit/core";

import { commit, git, init, scratch } from "../../../../test/git-fixture.js";
import { apiServer, call, runs } from "../support/api-workspace.js";
import { echoing } from "../support/ref-workspace.js";
import { base, manifest, pullServer, until, yearly } from "../support/pull-workspace.js";
import { inference, put } from "../support/server-workspace.js";
import { named, settingsFile, settingsOf, workflow, workflowId } from "../support/trigger-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** Every `set` of the server's key-value store first awaits `beforeSet`, when a test gives one. */
const kv = vi.hoisted(() => ({
  store: undefined as KeyValueStore | undefined,
  beforeSet: undefined as (() => Promise<void>) | undefined,
}));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return {
    ...actual,
    inMemoryKeyValueStore() {
      const store = actual.inMemoryKeyValueStore();
      kv.store = store;
      kv.beforeSet = undefined;
      return {
        ...store,
        async set(namespace: string, key: string, value: Json, ttlSeconds?: number) {
          await kv.beforeSet?.();
          return store.set(namespace, key, value, ttlSeconds);
        },
      };
    },
  };
});

/** The pull gate of the server opened last, so a test can queue a pull without a request that shutdown would drop. */
const gates = vi.hoisted(() => ({ last: undefined as { pull(): Promise<unknown> } | undefined }));

vi.mock("../../dist/pull/gate.js", async original => {
  const actual = await original<typeof import("../../src/pull/gate.js")>();
  return {
    ...actual,
    pullGate(...args: Parameters<typeof actual.pullGate>) {
      const gate = actual.pullGate(...args);
      gates.last = gate;
      return gate;
    },
  };
});

const stored = () => kv.store?.get("quasit/deployment", "commit");

/** Hold every later `set` until `release`. `entered` resolves once one is held. */
function holdSets() {
  const gate = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  kv.beforeSet = async () => {
    entered.resolve(undefined);
    await gate.promise;
  };
  const release = () => {
    gate.resolve(undefined);
  };
  return { entered: entered.promise, release };
}

/** `outer` waits on `wait`, which the fake driver holds, and then answers what `echo` answers. */
const outer = {
  "tasks/wait/task.yaml": inference("fake/hold"),
  "tasks/wait/task.md": "Wait.\n",
  "tasks/outer/task.yaml": manifest("tools: [{ alias: wait, target: wait }, { alias: echo, target: echo }]\n"),
  "tasks/outer/task.ts":
    "export default async (_: object, { tools }) => { await tools.wait({}); return tools.echo({}); };\n",
};

test("a run in flight finishes on its commit, and a run started after the pull runs the candidate", async () => {
  const p = await pullServer({ ...base, ...outer });
  const handle = await p.server.engine.start("outer", {});
  await p.fake.holding(1);
  const to = await p.advance(echoing("second"));
  const answer = await p.pull();
  expect([answer.status, answer.json]).toEqual([200, { commit: to, previous: p.head, changed: true }]);
  expect(p.seen("pulled")).toEqual([{ level: "info", msg: "pulled", from: p.head, to, tasks: 5, workflows: 1 }]);
  expect(p.server.commit).toBe(to);
  await expect(stored()).resolves.toEqual({ value: to });
  p.fake.release();
  await expect(handle.result).resolves.toMatchObject({ output: { from: "first" } });
  expect(await p.server.engine.runs.read(handle.runId)).toMatchObject({ commit: p.head });
  const after = await p.server.engine.invoke("echo", {});
  expect(after.output).toEqual({ from: "second" });
  expect(await p.server.engine.runs.read(after.runId)).toMatchObject({ commit: to });
});

test("a submodule bump changes the mounted tasks only once it is pulled", async () => {
  const service = join(await scratch(), "service");
  init(service);
  await put(service, { "echo/task.yaml": manifest(), "echo/task.ts": "export default () => ({ v: 'one' });\n" });
  commit(service);
  const p = await pullServer({ ...base, "mounts.yaml": "bundle: { path: vendor/service }\n" }, undefined, root => {
    git(root, "submodule", "add", "-q", service, "vendor/service");
  });
  await expect(p.server.engine.invoke("bundle/echo", {})).resolves.toMatchObject({ output: { v: "one" } });
  await put(service, { "echo/task.ts": "export default () => ({ v: 'two' });\n" });
  commit(service);
  git(join(p.root, "vendor/service"), "pull", "-q");
  const bumped = await p.advance({});
  await expect(p.server.engine.invoke("bundle/echo", {})).resolves.toMatchObject({ output: { v: "one" } });
  expect((await p.pull()).json).toMatchObject({ commit: bumped, changed: true });
  await expect(p.server.engine.invoke("bundle/echo", {})).resolves.toMatchObject({ output: { v: "two" } });
});

test("a workflow broken for want of its tasks starts once a pull adds them, and its problem clears", async () => {
  const flow = workflow("flow#claim", "flow", { source: "claim", every: 3600 });
  const p = await pullServer({ ...base, [settingsFile]: settingsOf([yearly, flow]) });
  const problem = { path: "/settings/workflows/1/task", code: "unknown_task" };
  const settings = async () => (await call(p.port, "GET", "/settings")).json as { problems: unknown[] };
  expect((await settings()).problems).toEqual([{ ...problem, message: "Unknown task at " + problem.path }]);
  const to = await p.advance({
    "tasks/claim/task.yaml": `description: Claim\ndriver: typescript\ninput: { type: object }\noutput: { type: object, properties: { items: { type: array } } }\n`,
    "tasks/claim/task.ts": "export default () => ({ items: [1] });\n",
    "tasks/flow/task.yaml": manifest("", "{ type: object, properties: { items: { type: array } } }"),
    "tasks/flow/task.ts": "export default () => ({});\n",
  });
  expect((await p.pull()).json).toMatchObject({ commit: to, changed: true });
  expect([p.server.tasks, p.server.workflows]).toEqual([5, 2]);
  await until(() => p.seen("run finished").some(entry => entry.workflow === workflowId("flow#claim")));
  const [run] = (await runs(p.server)).filter(summary => summary.task === "flow");
  expect(run).toMatchObject({
    status: "succeeded",
    commit: to,
    workflow: { id: workflowId("flow#claim"), name: "flow#claim" },
  });
  expect((await settings()).problems).toEqual([]);
  expect(p.seen("workflow broken")).toEqual([
    { level: "error", msg: "workflow broken", ...named("flow#claim"), code: "unknown_task" },
  ]);
});

test("a pull that leaves a broken workflow broken is not refused for it, and reports it no further", async () => {
  const lost = workflow("lost", "missing", { source: "schedule", with: { cron: "0 0 1 1 *" } });
  const p = await pullServer({ ...base, [settingsFile]: settingsOf([yearly, lost]) });
  expect(p.seen("workflow broken")).toEqual([
    { level: "error", msg: "workflow broken", ...named("lost"), code: "unknown_task" },
  ]);
  const to = await p.advance(echoing("second"));
  expect((await p.pull()).json).toMatchObject({ commit: to, changed: true });
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "second" } });
  expect(p.seen("workflow broken")).toHaveLength(1);
  const problems = [
    { path: "/settings/workflows/1/task", code: "unknown_task", message: "Unknown task at /settings/workflows/1/task" },
  ];
  expect((await call(p.port, "GET", "/settings")).json).toMatchObject({ version: 1, problems });
});

test("two pulls at once apply in order, and each answers for its own candidate", async () => {
  const p = await pullServer();
  const held = holdSets();
  const second = await p.advance(echoing("second"));
  const first = p.pull();
  await held.entered;
  const third = await p.advance(echoing("third"));
  // Asked of the gate itself, so it is asked before the first pull ends.
  const next = gates.last?.pull();
  held.release();
  expect((await first).json).toEqual({ commit: second, previous: p.head, changed: true });
  await expect(next).resolves.toEqual({ commit: third, previous: second, changed: true });
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "third" } });
  expect((await p.pull()).json).toEqual({ commit: third, previous: third, changed: false });
});

test("a store that cannot keep the candidate refuses the pull as unavailable, notified, and nothing switches", async () => {
  const p = await pullServer();
  kv.beforeSet = () => Promise.reject(new Error("The database is down"));
  const to = await p.advance(echoing("second"));
  const answer = await p.pull();
  expect([answer.status, answer.json]).toEqual([503, { code: "unavailable" }]);
  expect(p.seen("pull refused")).toEqual([
    {
      level: "error",
      msg: "pull refused",
      code: "unavailable",
      from: p.head,
      to,
      reason: "The deployed commit could not be stored",
    },
  ]);
  expect(await p.notified()).toEqual({ event: "pull refused", code: "unavailable", from: p.head, to });
  await p.unchanged();
});

test("a pull that waits for another while shutdown begins is refused as closed and not notified", async () => {
  const p = await pullServer();
  const held = holdSets();
  const to = await p.advance(echoing("second"));
  const first = p.pull().catch(() => undefined);
  await held.entered;
  const next = gates.last?.pull();
  const closing = p.server.close({ graceMs: 0 });
  held.release();
  await closing;
  await first;
  await expect(next).resolves.toEqual({ code: "closed" });
  expect(p.seen("pull refused")).toEqual([
    { level: "error", msg: "pull refused", code: "closed", from: to, reason: "The server is closing" },
  ]);
  expect(p.entries.filter(entry => entry.event === "pull refused")).toEqual([]);
});

test("shutdown waits for a pull in flight before it closes the stores", async () => {
  const p = await pullServer();
  const held = holdSets();
  const to = await p.advance(echoing("second"));
  const pulled = gates.last?.pull();
  await held.entered;
  let closed = false;
  const closing = p.server.close({ graceMs: 0 }).then(() => (closed = true));
  // The engine closes just before shutdown waits for the gate, and nothing after that waits for long.
  await until(() => p.fake.closed === 1);
  await sleep(1000);
  expect(closed).toBe(false);
  held.release();
  await expect(closing).resolves.toBe(true);
  await expect(pulled).resolves.toEqual({ commit: to, previous: p.head, changed: true });
  await expect(stored()).resolves.toEqual({ value: to });
});

test("/pull answers only POST with no body or an empty object, and without a ref there is no such path", async () => {
  const p = await pullServer();
  const get = await call(p.port, "GET", "/pull");
  expect([get.status, get.headers.allow, get.json]).toEqual([405, "POST", { code: "method_not_allowed" }]);
  expect((await p.pull('{"force":true}')).json).toEqual({ code: "invalid" });
  expect((await p.pull("[]")).status).toBe(400);
  const same = { commit: p.head, previous: p.head, changed: false };
  expect(await p.pull("{}")).toMatchObject({ status: 200, json: same });
  expect(await p.pull()).toMatchObject({ status: 200, json: same });
  // An empty object padded past 1,024 bytes, so only the size refuses it.
  expect(await p.pull(`{${" ".repeat(1024)}}`)).toMatchObject({ status: 413, json: { code: "limit" } });
  // JSON's own whitespace around the object is fine, but whitespace alone is no body.
  expect(await p.pull(" {}\n")).toMatchObject({ status: 200, json: same });
  expect(await p.pull(" ")).toMatchObject({ status: 400, json: { code: "invalid" } });
  const tree = await apiServer();
  const answer = await call(tree.port, "POST", "/pull", "");
  expect([answer.status, answer.json]).toEqual([404, { code: "not_found" }]);
});

test.each([
  ["adds", base],
  ["changes", { ...base, "quasit.yaml": "onFailure: notify\n" }],
])("a pull that %s quasit.yaml changes no setting, and the server runs the candidate", async (_, files) => {
  const p = await pullServer(files);
  const before = (await call(p.port, "GET", "/settings")).json;
  const to = await p.advance({ ...echoing("second"), "quasit.yaml": "onFailure: nope\nlimits: { maxBytes: 1 }\n" });
  expect((await p.pull()).json).toEqual({ commit: to, previous: p.head, changed: true });
  expect((await call(p.port, "GET", "/settings")).json).toEqual(before);
  await expect(p.server.engine.invoke("echo", { text: "longer than a byte" })).resolves.toMatchObject({
    output: { from: "second" },
  });
  expect(p.seen("failure task broken")).toEqual([]);
});
