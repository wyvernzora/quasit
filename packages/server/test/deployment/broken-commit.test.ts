import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";
import { type LogEntry, openServer } from "@quasit/server";

import { git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { api, base, manifest, pullServer, until, yearly } from "../support/pull-workspace.js";
import { fakeInference } from "../support/server-workspace.js";
import { named, settingsFile, workflow, workflowId, workspaceSettings } from "../support/trigger-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const items = "{ type: object, properties: { items: { type: array } } }";
/** A workflow whose source polls at once when it starts, so its run shows that it was started. */
const flow = workflow("flow#claim", "flow", { source: "claim", every: 3600 });
const polled = {
  ...base,
  "tasks/claim/task.yaml": `description: Claim\ndriver: typescript\ninput: { type: object }\noutput: ${items}\n`,
  "tasks/claim/task.ts": "export default () => ({ items: [1] });\n",
  "tasks/flow/task.yaml": manifest("", items),
  "tasks/flow/task.ts": "export default () => ({});\n",
  [settingsFile]: JSON.stringify({ workflows: [yearly, flow], connections: { api }, server: { onFailure: "notify" } }),
};
/** A manifest that does not parse: it lacks every field but one. */
const bad = { "tasks/bad/task.yaml": "description: Bad\n" };

/** The problems that `GET /settings` answers. */
async function problems(port: number) {
  const { json } = await call(port, "GET", "/settings");
  return (json as { problems: { path: string; code: string; message: string }[] }).problems;
}

const workflowsBroken = [
  { path: "/settings/workflows/0/task", code: "unknown_task", message: "Unknown task at /settings/workflows/0/task" },
  { path: "/settings/workflows/1/task", code: "unknown_task", message: "Unknown task at /settings/workflows/1/task" },
  { path: "/settings/server/onFailure", code: "unknown_task", message: "Unknown task at /settings/server/onFailure" },
];

test("a commit whose manifest does not parse starts with no tasks, the workspace problem first and nothing started", async () => {
  const p = await pullServer({ ...polled, ...bad });
  const message = expect.stringMatching(new RegExp("^" + p.head.slice(0, 12) + ":tasks/bad/task\\.yaml: ")) as string;
  const workspace = { path: "/workspace", code: "workspace_invalid", message };
  expect(await problems(p.port)).toEqual([workspace, ...workflowsBroken]);
  expect([p.server.commit, p.server.tasks, p.server.workflows]).toEqual([p.head, 0, 2]);
  expect(p.seen("workspace broken")).toEqual([
    { level: "error", msg: "workspace broken", code: workspace.code, message },
  ]);
  expect(p.seen("workflow broken").map(entry => entry.workflow)).toEqual([
    workflowId("yearly"),
    workflowId("flow#claim"),
  ]);
  expect(p.seen("run started")).toEqual([]);
  expect((await call(p.port, "GET", "/commit")).json).toMatchObject({ commit: p.head });
  await expect(p.server.engine.invoke("echo", {})).rejects.toMatchObject({ code: codes.invalid });
});

test("a pull of a fixed commit loads it, clears the problems and starts the workflow, with no restart", async () => {
  const p = await pullServer({ ...polled, ...bad });
  const to = await p.advance({}, ["tasks/bad"]);
  expect((await p.pull()).json).toEqual({ commit: to, previous: p.head, changed: true });
  expect(await problems(p.port)).toEqual([]);
  expect([p.server.commit, p.server.tasks]).toEqual([to, 5]);
  await until(() => p.seen("run finished").some(entry => entry.workflow === flow.id));
  expect((await call(p.port, "GET", "/commit")).json).toMatchObject({ commit: to });
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "first" } });
  expect(p.seen("workspace broken")).toHaveLength(1);
});

test("a pull of another broken commit, or of the same one, is refused and changes nothing", async () => {
  const p = await pullServer({ ...polled, ...bad });
  const before = await problems(p.port);
  const refused = async (to: string) => {
    const answer = await p.pull();
    expect([answer.status, answer.json]).toEqual([422, { code: "rejected" }]);
    expect(p.seen("pull refused").at(-1)).toMatchObject({ code: "rejected", from: p.head, to });
  };
  await refused(p.head);
  await refused(await p.advance({ "tasks/worse/task.yaml": "description: Worse\n" }));
  expect(await problems(p.port)).toEqual(before);
  expect([p.server.commit, p.server.tasks]).toEqual([p.head, 0]);
  expect(p.seen("workspace broken")).toHaveLength(1);
  expect(p.seen("run started")).toEqual([]);
});

test("while nothing loads, a pull loads a rewritten ref, and once it has loaded only a fast-forward is pulled", async () => {
  const p = await pullServer({ ...polled, ...bad });
  git(p.root, "rm", "-q", "-r", "tasks/bad");
  git(p.root, "commit", "-q", "--amend", "-m", "Fixed");
  const fixed = git(p.root, "rev-parse", "HEAD");
  expect((await p.pull()).json).toEqual({ commit: fixed, previous: p.head, changed: true });
  expect(await problems(p.port)).toEqual([]);
  git(p.root, "commit", "-q", "--amend", "--allow-empty", "-m", "Rewritten");
  const answer = await p.pull();
  expect([answer.status, answer.json]).toEqual([409, { code: "not_fast_forward" }]);
  expect(p.server.commit).toBe(fixed);
});

test("a restart on the still-broken tip starts the same way again and logs it once", async () => {
  const p = await pullServer({ ...polled, ...bad });
  const first = await problems(p.port);
  await p.server.close({ graceMs: 0 });
  const entries: LogEntry[] = [];
  const again = await openServer({
    workspace: p.root,
    ref: "main",
    memory: true,
    ...(await workspaceSettings(p.root)),
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fakeInference().driver),
    log: entry => entries.push(entry),
  });
  try {
    expect(await problems(again.apiPort ?? 0)).toEqual(first);
    expect(entries.filter(entry => entry.msg === "workspace broken")).toHaveLength(1);
    expect([again.commit, again.tasks]).toEqual([p.head, 0]);
  } finally {
    await again.close({ graceMs: 0 });
  }
});

test("a commit with a task named inside the key-value tools starts with no tasks and says why", async () => {
  const p = await pullServer({
    ...base,
    "tasks/kv/peek/task.yaml": manifest(),
    "tasks/kv/peek/task.ts": "export default () => ({});\n",
  });
  const message = "The task name kv/peek is inside the namespace of the server's own tools";
  expect((await problems(p.port))[0]).toEqual({ path: "/workspace", code: "workspace_invalid", message });
  expect(p.seen("workspace broken")).toEqual([
    { level: "error", msg: "workspace broken", code: "workspace_invalid", message },
  ]);
  expect(p.seen("workflow broken")).toEqual([
    { level: "error", msg: "workflow broken", ...named("yearly"), code: "unknown_task" },
  ]);
});
