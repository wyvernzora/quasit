import { setImmediate, setTimeout as sleep } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import type { KeyValueStore } from "@quasit/core";

import { echoing, serveAt } from "./ref-workspace.js";
import { call } from "./api-workspace.js";
import { base, http, manifest, pullServer, yearly } from "./pull-workspace.js";
import { workflow } from "./trigger-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** Every server keeps its key-value entries in one store, as servers on one database do. */
const kv = vi.hoisted(() => ({ shared: undefined as KeyValueStore | undefined }));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return { ...actual, inMemoryKeyValueStore: () => (kv.shared ??= actual.inMemoryKeyValueStore()) };
});

const stored = () => kv.shared?.get("quasit/deployment", "commit");

test.each([
  ["quasit.yaml", "onFailure: notify\ncaptureConversation: true\n"],
  ["connections.yaml", `api: ${http}\nother: ${http}\n`],
])("a candidate that changes %s is stored and answered with a restart, which runs it", async (file, text) => {
  kv.shared = undefined;
  const p = await pullServer();
  const added = { "tasks/added/task.yaml": manifest(), "tasks/added/task.ts": "export default () => ({});\n" };
  const to = await p.advance({ ...echoing("second"), ...added, [file]: text });
  const answer = await p.pull();
  expect([answer.status, answer.json]).toEqual([200, { commit: to, previous: p.head, changed: true, restart: true }]);
  // The counts the server runs until the restart, not the candidate's four tasks.
  expect(p.seen("pulled")).toEqual([
    { level: "info", msg: "pulled", from: p.head, to, tasks: 3, workflows: 1, restart: true },
  ]);
  const waited = sleep(5000).then(() => "still running");
  await expect(Promise.race([p.server.restart.then(() => "restarting"), waited])).resolves.toBe("restarting");
  await expect(stored()).resolves.toEqual({ value: to });
  // Until it is closed the server runs what it ran, and pulls nothing more.
  await p.unchanged();
  await p.advance(echoing("third"));
  expect((await p.pull()).json).toEqual({ code: "closed" });
  expect(p.seen("pull refused")).toMatchObject([{ code: "closed", reason: "The server is restarting" }]);
  const { server } = await serveAt(p.root, "main");
  expect(server.commit).toBe(to);
  await expect(server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "second" } });
});

test("a candidate whose configuration change is itself invalid is refused and asks for no restart", async () => {
  kv.shared = undefined;
  const p = await pullServer();
  let restarted = false;
  void p.server.restart.then(() => (restarted = true));
  await p.advance({ "quasit.yaml": "onFailure: nope\n" });
  const answer = await p.pull();
  expect([answer.status, answer.json]).toEqual([422, { code: "rejected" }]);
  for (let turn = 0; turn < 5; turn++) await setImmediate();
  expect(restarted).toBe(false);
  await expect(stored()).resolves.toEqual({ value: p.head });
  await p.unchanged();
});

test("a settings write once a pull has asked for a restart is refused as closed and stores nothing", async () => {
  kv.shared = undefined;
  const daily = {
    "tasks/daily/task.yaml": manifest("", "{ type: object, properties: { items: { type: array } } }"),
    "tasks/daily/task.ts": "export default () => ({});\n",
  };
  const p = await pullServer({ ...base, ...daily });
  await p.advance({ "connections.yaml": `api: ${http}\nother: ${http}\n` }, ["tasks/daily"]);
  expect((await p.pull()).json).toMatchObject({ changed: true, restart: true });
  const workflows = [yearly, workflow("daily", "daily", { source: "schedule", with: { cron: "0 0 1 1 *" } })];
  const put = await call(p.port, "PUT", "/settings", JSON.stringify({ version: 1, settings: { workflows } }));
  expect([put.status, put.json]).toEqual([503, { code: "closed" }]);
  expect((await call(p.port, "GET", "/settings")).json).toMatchObject({ version: 1, problems: [] });
});
