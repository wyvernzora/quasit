import { realpath, rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";
import { openServer } from "@quasit/server";

import { apiServer, call } from "../support/api-workspace.js";
import { manifest, yearly } from "../support/pull-workspace.js";
import { echo, fakeInference, put, serverWorkspace, settingsFile } from "../support/server-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** `echo`, and the task `yearly` that an enabled workflow of the settings starts on a schedule that does not fire. */
const files = {
  ...echo,
  "tasks/yearly/task.yaml": manifest("", "{ type: object, properties: { items: { type: array } } }"),
  "tasks/yearly/task.ts": "export default () => ({});\n",
  [settingsFile]: JSON.stringify({ workflows: [yearly] }),
};
/** A manifest that does not parse: it lacks every field but one. */
const bad = { "tasks/bad/task.yaml": "description: Bad\n" };
const broken = {
  path: "/settings/workflows/0/task",
  code: "unknown_task",
  message: "Unknown task at /settings/workflows/0/task",
};

interface Settings {
  version: number;
  settings: object;
  problems: { path: string; code: string; message: string }[];
}
const settings = async (port: number) => (await call(port, "GET", "/settings")).json as Settings;
/** Each workflow's state: one the scheduler runs has a next tick. */
const workflowStates = async (port: number) =>
  ((await call(port, "GET", "/workflows/state")).json as { workflows: object[] }).workflows;

test("a working tree that does not load at start-up starts with the problem, and works once the file is fixed", async () => {
  const { server, port, entries, workspace } = await apiServer({ ...files, ...bad });
  const message = expect.stringMatching(/^tasks\/bad\/task\.yaml: /) as string;
  const { version, settings: document, problems } = await settings(port);
  expect(problems).toEqual([{ path: "/workspace", code: "workspace_invalid", message }, broken]);
  expect(entries.filter(entry => entry.msg === "workspace broken")).toEqual([
    { level: "error", msg: "workspace broken", code: "workspace_invalid", message },
  ]);
  expect([server.commit, server.tasks, server.workflows]).toEqual([undefined, 0, 1]);
  await expect(server.engine.invoke("echo", { a: 1 })).rejects.toMatchObject({ code: codes.invalid });
  await rm(join(workspace, "tasks/bad"), { recursive: true });
  await expect(server.engine.invoke("echo", { a: 1 })).resolves.toMatchObject({ output: { a: 1 } });
  // A run reads the tree again, but only a settings write works the settings out again.
  expect(await workflowStates(port)).toEqual([{ id: yearly.id }]);
  const stored = await call(port, "PUT", "/settings", JSON.stringify({ version, settings: document }));
  expect([stored.status, (stored.json as Settings).problems]).toEqual([200, []]);
  expect((await settings(port)).problems).toEqual([]);
  expect(await workflowStates(port)).toEqual([{ id: yearly.id, nextAt: expect.any(Number) as number }]);
});

test("a settings write over a tree that stopped loading is stored and answers the workspace problem first", async () => {
  const { port, entries, workspace } = await apiServer(files);
  const { version, settings: document } = await settings(port);
  await put(workspace, bad);
  const stored = await call(port, "PUT", "/settings", JSON.stringify({ version, settings: document }));
  expect(stored.status).toBe(200);
  const { problems } = stored.json as Settings;
  expect(problems.map(problem => problem.path)).toEqual(["/workspace", broken.path]);
  expect(problems[0]).toMatchObject({
    code: "workspace_invalid",
    message: expect.stringMatching(/^tasks\/bad\/task\.yaml: /) as string,
  });
  const added = {
    ...document,
    workflows: [yearly, { ...yearly, id: "7c3e1bd4-0000-4000-8000-000000000000", name: "again" }],
  };
  const refused = await call(port, "PUT", "/settings", JSON.stringify({ version: version + 1, settings: added }));
  expect([refused.status, refused.json]).toEqual([
    400,
    { code: "invalid", message: "Unknown task at /settings/workflows/1/task" },
  ]);
  expect(
    await call(port, "PUT", "/settings", JSON.stringify({ version: version + 1, settings: document })),
  ).toMatchObject({ status: 200 });
  expect(entries.filter(entry => entry.msg === "workspace broken")).toHaveLength(1);
});

test("a refused settings write works out again what the tree breaks, so problems agree with the refusal", async () => {
  const { port, entries, workspace } = await apiServer(files);
  const { version, settings: document } = await settings(port);
  const other = { ...yearly, id: "7c3e1bd4-0000-4000-8000-000000000000", name: "other", task: "nowhere" };
  const adding = JSON.stringify({ version, settings: { ...document, workflows: [yearly, other] } });
  await put(workspace, bad);
  expect((await call(port, "PUT", "/settings", adding)).status).toBe(400);
  expect((await settings(port)).problems.map(problem => problem.path)).toEqual(["/workspace", broken.path]);
  expect(entries.filter(entry => entry.msg === "workspace broken")).toHaveLength(1);
  await rm(join(workspace, "tasks/bad"), { recursive: true });
  expect((await call(port, "PUT", "/settings", adding)).status).toBe(400);
  expect((await settings(port)).problems).toEqual([]);
});

test("a missing mount starts with the problem, whose message holds no path of the server's disk", async () => {
  const { port, workspace } = await apiServer({ ...files, "mounts.yaml": "lib:\n  path: vendor/lib\n" });
  const [problem] = (await settings(port)).problems;
  expect(problem).toEqual({
    path: "/workspace",
    code: "workspace_invalid",
    message: "mounts.yaml: No such directory: vendor/lib",
  });
  for (const root of [workspace, await realpath(workspace)]) {
    expect(problem?.message).not.toContain(root);
  }
});

test("a workspace directory that cannot be opened still fails start-up", async () => {
  const workspace = join(await serverWorkspace({}), "missing");
  const opening = openServer({
    workspace,
    memory: true,
    env: {},
    inference: () => Promise.resolve(fakeInference().driver),
  });
  await expect(opening).rejects.toMatchObject({ code: "ENOENT" });
});
