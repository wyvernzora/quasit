import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { openServer } from "@quasit/server";

import { git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { manifest } from "../support/pull-workspace.js";
import { checked, described, publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";
import { fakeInference, inference } from "../support/server-workspace.js";
import { workspaceSettings } from "../support/trigger-workspace.js";

// Each publish checks the draft's types in a worker and each run starts one, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const second = echoing("second");

test("a publish adds one commit of the draft on the deployed commit, deploys it, moves the branch and cleans the draft", async () => {
  const p = await publishServer();
  const added = { "tasks/added/task.yaml": manifest(), "tasks/added/task.ts": "export default () => ({});\n" };
  const version = await p.draft({ ...second, ...added });
  const answer = await p.publish(version, "Say second\n\nWith a body.");
  const to = p.branch();
  expect([answer.status, answer.json]).toEqual([200, { commit: to, previous: p.head }]);
  expect(git(p.root, "rev-list", "--count", `${p.head}..${to}`)).toBe("1");
  expect(described(p.root, to)).toEqual({
    author: "Quasit <quasit@localhost>",
    committer: "Quasit <quasit@localhost>",
    parents: p.head,
    message: "Say second\n\nWith a body.",
    signed: false,
  });
  expect(git(p.root, "diff", "--name-status", p.head, to).split("\n")).toEqual([
    "A\ttasks/added/task.ts",
    "A\ttasks/added/task.yaml",
    "M\ttasks/echo/task.ts",
  ]);
  expect(git(p.root, "cat-file", "blob", to + ":tasks/echo/task.ts")).toBe(second["tasks/echo/task.ts"].trim());
  expect((await call(p.port, "GET", "/commit")).json).toMatchObject({ commit: to });
  expect([p.server.commit, p.server.tasks, p.server.workflows]).toEqual([to, 4, 1]);
  const run = await p.server.engine.invoke("echo", {});
  expect(run.output).toEqual({ from: "second" });
  expect(await p.server.engine.runs.read(run.runId)).toMatchObject({ commit: to });
  const clean = await p.read();
  expect(clean).toEqual({ version: clean.version, base: to, overlay: {}, published: { commit: to, version } });
  expect(clean.version).toBeGreaterThan(version);
  expect(p.seen("published")).toEqual([
    { level: "info", msg: "published", version, from: p.head, to, tasks: 4, workflows: 1 },
  ]);
  expect(p.seen("publish refused")).toEqual([]);
});

test("the publisher of the settings writes the next publish, with no restart", async () => {
  const p = await publishServer();
  const { version, settings } = (await call(p.port, "GET", "/settings")).json as {
    version: number;
    settings: { server: object };
  };
  const publisher = { name: "Ops Team", email: "ops@example.invalid" };
  const server = { ...settings.server, publisher };
  const stored = await call(p.port, "PUT", "/settings", JSON.stringify({ version, settings: { ...settings, server } }));
  expect(stored.status).toBe(200);
  const answer = await p.publish(await p.draft(second));
  expect(answer.status).toBe(200);
  expect(described(p.root, p.branch())).toMatchObject({
    author: "Ops Team <ops@example.invalid>",
    committer: "Ops Team <ops@example.invalid>",
  });
});

/** `outer` waits on `wait`, which the fake driver holds, and then answers what `echo` answers. */
const outer = {
  "tasks/wait/task.yaml": inference("fake/hold"),
  "tasks/wait/task.md": "Wait.\n",
  "tasks/outer/task.yaml": manifest("tools: [{ alias: wait, target: wait }, { alias: echo, target: echo }]\n"),
  "tasks/outer/task.ts":
    'import type { Context } from "./types.js";\n' +
    "export default async (_: object, { tools }: Context) => { await tools.wait({}); return tools.echo({}); };\n",
};

test("a run in flight finishes on its commit, and its source still reads there after two publishes", async () => {
  const p = await publishServer({ ...checked, ...outer });
  const handle = await p.server.engine.start("outer", {});
  await p.fake.holding(1);
  expect((await p.publish(await p.draft(second))).status).toBe(200);
  const once = p.branch();
  expect((await p.publish(await p.draft(echoing("third")))).status).toBe(200);
  const latest = p.branch();
  expect(git(p.root, "log", "-1", "--format=%P", latest)).toBe(once);
  p.fake.release();
  await expect(handle.result).resolves.toMatchObject({ output: { from: "first" } });
  expect(await p.server.engine.runs.read(handle.runId)).toMatchObject({ commit: p.head });
  const source = await call(p.port, "GET", `/runs/${handle.runId}/source/echo`);
  const first = echoing("first");
  const files = [
    { name: "task.yaml", text: first["tasks/echo/task.yaml"] },
    { name: "task.ts", text: first["tasks/echo/task.ts"] },
  ];
  expect([source.status, source.json]).toEqual([200, { task: "echo", commit: p.head, files }]);
  const after = await p.server.engine.invoke("echo", {});
  expect(after.output).toEqual({ from: "third" });
  expect(await p.server.engine.runs.read(after.runId)).toMatchObject({ commit: latest });
});

test("two publishes at once: exactly one applies and the other is refused as the workspace being busy", async () => {
  const p = await publishServer();
  const version = await p.draft(second);
  const answers = await Promise.all([p.publish(version), p.publish(version)]);
  const statuses = answers.map(answer => answer.status).sort();
  expect(statuses).toEqual([200, 409]);
  expect(answers.find(answer => answer.status === 409)?.json).toEqual({ code: "workspace_busy" });
  expect(git(p.root, "rev-list", "--count", `${p.head}..main`)).toBe("1");
  expect(p.server.commit).toBe(p.branch());
});

test("a publish leaves the index and the working tree of a repository that has them byte for byte as they were", async () => {
  const p = await publishServer();
  const files = ["tasks/echo/task.ts", "tasks/echo/task.yaml", "settings.json"];
  const read = () => Promise.all([".git/index", ...files].map(path => readFile(join(p.root, path))));
  const before = await read();
  const status = git(p.root, "status", "--porcelain");
  expect((await p.publish(await p.draft(second))).status).toBe(200);
  expect(await read()).toEqual(before);
  expect(status).toBe("");
  // The checked-out branch moved, so the untouched working tree now reads as the publish undone.
  expect(git(p.root, "status", "--porcelain")).toBe("M  tasks/echo/task.ts");
});

test("with --memory the next start resolves the ref, which the publish moved, and forgets the draft", async () => {
  const p = await publishServer();
  expect((await p.publish(await p.draft(second))).status).toBe(200);
  await p.server.close({ graceMs: 0 });
  const next = await openServer({
    workspace: p.root,
    ref: "main",
    memory: true,
    publish: true,
    ...(await workspaceSettings(p.root)),
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fakeInference().driver),
  });
  try {
    expect(next.commit).toBe(p.branch());
    const draft = await call(next.apiPort ?? 0, "GET", "/draft");
    expect(draft.json).toEqual({ version: 0, base: p.branch(), overlay: {} });
    await expect(next.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "second" } });
  } finally {
    await next.close({ graceMs: 0 });
  }
});
