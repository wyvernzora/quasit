import { expect, test, vi } from "vitest";

import type { KeyValueStore } from "@quasit/core";

import { git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { recorded } from "../support/failure-workspace.js";
import { base, manifest, pullServer, until, yearly } from "../support/pull-workspace.js";
import { withServer } from "../support/server-workspace.js";
import { workflowId } from "../support/trigger-workspace.js";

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
    ["tasks/yearly"],
    `Workflow ${workflowId("yearly")}: Unknown task at /settings/workflows/0/task`,
  ],
  ["no task the failure task names", {}, ["tasks/notify"], "Unknown task at /settings/server/onFailure"],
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
  const to = await p.advance({}, ["tasks/yearly"]);
  expect((await p.pull()).status).toBe(422);
  await p.unchanged();
  const paused = JSON.stringify({ version: 1, settings: { workflows: [{ ...yearly, enabled: false }] } });
  expect((await call(p.port, "PUT", "/settings", paused)).status).toBe(200);
  expect((await p.pull()).json).toMatchObject({ commit: to, changed: true });
  expect([p.server.commit, p.server.workflows]).toEqual([to, 0]);
  expect(p.seen("workflow broken")).toEqual([]);
});

test("a candidate that leaves a broken failure task broken passes, and one that adds its task makes it work", async () => {
  const p = await pullServer(withServer(base, { onFailure: "late" }));
  const broken = { path: "/settings/server/onFailure", code: "unknown_task", message: expect.any(String) as string };
  const problems = async () => ((await call(p.port, "GET", "/settings")).json as { problems: unknown[] }).problems;
  expect(await problems()).toEqual([broken]);
  const untouched = await p.advance({
    "tasks/other/task.yaml": manifest(),
    "tasks/other/task.ts": "export default () => ({});\n",
  });
  expect((await p.pull()).json).toMatchObject({ commit: untouched, changed: true });
  expect(await problems()).toEqual([broken]);
  const added = await p.advance({
    "tasks/late/task.yaml": manifest(),
    "tasks/late/task.ts": "export default (input: object) => input;\n",
    "tasks/boom/task.yaml": manifest(),
    "tasks/boom/task.ts": 'export default () => { throw new Error("boom"); };\n',
  });
  expect((await p.pull()).json).toMatchObject({ commit: added, changed: true });
  expect(await problems()).toEqual([]);
  expect(p.seen("failure task broken")).toHaveLength(1);
  // The repaired failure task receives the next notice.
  const { runId } = (await call(p.port, "POST", "/runs", '{"task":"boom"}')).json as { runId: string };
  await until(() => p.seen("notification sent").length > 0 || p.seen("notification failed").length > 0);
  await p.server.close({ graceMs: 60_000 });
  const inputs = (await recorded(p.server, "late")).map(run => run.input);
  expect(inputs).toEqual([{ event: "run failed", task: "boom", runId, code: expect.any(String) as string }]);
});
