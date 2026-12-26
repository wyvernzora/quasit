import { expect, test, vi } from "vitest";

import type { KeyValueStore } from "@quasit/core";

import { git } from "../../../test/git-fixture.js";

import { call } from "./api-workspace.js";
import { http, manifest, pullServer, yearly } from "./pull-workspace.js";
import { workflowId } from "./trigger-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** The key-value store of the server opened last, where it keeps its deployed commit. */
const kv = vi.hoisted(() => ({ store: undefined as KeyValueStore | undefined }));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return { ...actual, inMemoryKeyValueStore: () => (kv.store = actual.inMemoryKeyValueStore()) };
});

const stored = () => kv.store?.get("quasit/deployment", "commit");
const bundle = (path = "vendor/bundle") => ({
  [`${path}/call/task.yaml`]: manifest("tools: [{ alias: api, target: api/request }]\n"),
  [`${path}/call/task.ts`]: "export default () => ({});\n",
});

test("a rewritten ref is refused as not a fast-forward, logged and notified, and nothing changes", async () => {
  const p = await pullServer();
  git(p.root, "commit", "-q", "--amend", "--allow-empty", "-m", "Rewritten");
  const to = git(p.root, "rev-parse", "HEAD");
  const answer = await p.pull();
  expect([answer.status, answer.json]).toEqual([409, { code: "not_fast_forward" }]);
  const reason = `${to.slice(0, 12)} does not descend from ${p.head.slice(0, 12)}`;
  expect(p.seen("pull refused")).toEqual([
    { level: "error", msg: "pull refused", code: "not_fast_forward", from: p.head, to, reason },
  ]);
  expect(await p.notified()).toEqual({ event: "pull refused", code: "not_fast_forward", from: p.head, to });
  await expect(stored()).resolves.toEqual({ value: p.head });
  await p.unchanged();
});

test.each([
  ["an invalid task", { "tasks/bad/task.yaml": "description: Bad\n" }, [], /^[0-9a-f]{12}:tasks\/bad\/task\.yaml: /],
  [
    "no task an enabled workflow starts",
    {},
    ["workflows/yearly"],
    `Workflow ${workflowId("yearly")}: Unknown task at /settings/workflows/0/task`,
  ],
  [
    "a trigger declared under tasks/",
    {
      "tasks/flow/task.yaml": manifest('triggers: [{ source: schedule, with: { cron: "0 0 1 1 *" } }]\n'),
      "tasks/flow/task.ts": "export default () => ({});\n",
    },
    [],
    /^[0-9a-f]{12}:tasks\/flow\/task\.yaml: A task under tasks\/ cannot declare triggers; triggers belong under workflows\/$/,
  ],
  ["an onFailure that names no task", {}, ["tasks/notify"], "quasit.yaml: No task named notify at /onFailure"],
  ["a broken quasit.yaml", { "quasit.yaml": "onFailure: [\n" }, [], /^quasit\.yaml: Invalid YAML /],
  ["a broken connections.yaml", { "connections.yaml": "api: { driver: nope }\n" }, [], /^connections\.yaml: /],
  [
    "a connection with a reserved name",
    { "connections.yaml": `api: ${http}\nkv: ${http}\n` },
    [],
    "connections.yaml: The connection name kv is reserved for the server's own tools",
  ],
  [
    "a mount named like a connection",
    { "mounts.yaml": "api: { path: vendor/bundle }\n", ...bundle() },
    [],
    "mounts.yaml: The mount name api is taken by a connection",
  ],
  [
    "a bundle task bound outside its grants",
    { "mounts.yaml": "bundle: { path: vendor/bundle }\n", ...bundle() },
    [],
    /api\/request/,
  ],
])(
  "a candidate with %s is refused as rejected, logged and notified, and nothing changes",
  async (_, files, removed, why) => {
    const p = await pullServer();
    const to = await p.advance(files, removed);
    const answer = await p.pull("{}");
    expect([answer.status, answer.json]).toEqual([422, { code: "rejected" }]);
    const [line] = p.seen("pull refused");
    expect(line).toEqual({
      level: "error",
      msg: "pull refused",
      code: "rejected",
      from: p.head,
      to,
      reason: line?.reason,
    });
    expect(line?.reason).toMatch(why);
    expect(await p.notified()).toEqual({ event: "pull refused", code: "rejected", from: p.head, to });
    await expect(stored()).resolves.toEqual({ value: p.head });
    await p.unchanged();
  },
);

test("a pull refused for deleting the task of an enabled workflow passes once the workflow is paused", async () => {
  const p = await pullServer();
  const to = await p.advance({}, ["workflows/yearly"]);
  expect((await p.pull()).status).toBe(422);
  await p.unchanged();
  const paused = JSON.stringify({ version: 1, settings: { workflows: [{ ...yearly, enabled: false }] } });
  expect((await call(p.port, "PUT", "/settings", paused)).status).toBe(200);
  expect((await p.pull()).json).toMatchObject({ commit: to, changed: true, restart: false });
  expect([p.server.commit, p.server.workflows]).toEqual([to, 0]);
  expect(p.seen("workflow broken")).toEqual([]);
});
