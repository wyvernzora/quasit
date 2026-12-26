import { rm } from "node:fs/promises";
import { join } from "node:path";

import { beforeEach, expect, test, vi } from "vitest";

import type { RunStore } from "@quasit/core";

import { commit, git, init, scratch } from "../../../test/git-fixture.js";

import { call } from "./api-workspace.js";
import { base, manifest, pullServer, yearly as yearlyFlow } from "./pull-workspace.js";
import { echoing, repository, serveAt } from "./ref-workspace.js";
import { put } from "./server-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** Every server a test opens keeps its history in one store, as servers over one database do. */
const history = vi.hoisted(() => ({ store: undefined as RunStore | undefined }));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return { ...actual, inMemoryRunStore: () => (history.store ??= actual.inMemoryRunStore()) };
});

beforeEach(() => {
  history.store = undefined;
});

const source = (port: number, runId: string, task: string, method = "GET") =>
  call(port, method, `/runs/${runId}/source/${task}`);

/** The answer for `task` at `commit`: its manifest, then its implementation file. */
function files(task: string, commit: string, manifest: string, implementation: string, file = "task.ts") {
  const listed = [
    { name: "task.yaml", text: manifest },
    { name: file, text: implementation },
  ];
  return [200, { task, commit, files: listed }];
}

const notFound = [404, { code: "not_found" }];
const answer = async (sent: ReturnType<typeof call>) => {
  const { status, json } = await sent;
  return [status, json];
};

const first = echoing("first");
const yaml = first["tasks/echo/task.yaml"];

test("a run's tasks are read at its commit after the deployed commit has moved on", async () => {
  const p = await pullServer();
  const before = await p.server.engine.invoke("echo", {});
  const yearly = [base["workflows/yearly/task.yaml"], base["workflows/yearly/task.ts"]] as const;
  const second = echoing("second");
  const to = await p.advance(second, ["workflows/yearly"]);
  // A pull that deletes a task an enabled workflow starts is refused, so the workflow is paused first.
  const paused = { workflows: [{ ...yearlyFlow, enabled: false }] };
  expect((await call(p.port, "PUT", "/settings", JSON.stringify({ version: 1, settings: paused }))).status).toBe(200);
  expect((await p.pull()).json).toMatchObject({ commit: to, changed: true, restart: false });
  const after = await p.server.engine.invoke("echo", {});
  expect(await answer(source(p.port, before.runId, "echo"))).toEqual(
    files("echo", p.head, yaml, first["tasks/echo/task.ts"]),
  );
  expect(await answer(source(p.port, before.runId, "yearly"))).toEqual(files("yearly", p.head, ...yearly));
  expect(await answer(source(p.port, after.runId, "echo"))).toEqual(
    files("echo", to, yaml, second["tasks/echo/task.ts"]),
  );
  expect(await answer(source(p.port, after.runId, "yearly"))).toEqual(notFound);
  expect(await answer(source(p.port, after.runId, "nothing"))).toEqual(notFound);
  expect(await answer(source(p.port, "no-such-run", "echo"))).toEqual(notFound);
});

test("a task whose name holds slashes is read through the rest of the path", async () => {
  const implementation = "export default () => ({ queue: 'support' });\n";
  const nested = { "tasks/support/route/task.yaml": manifest(), "tasks/support/route/task.ts": implementation };
  const p = await pullServer({ ...base, ...nested });
  const { runId } = await p.server.engine.invoke("echo", {});
  expect(await answer(source(p.port, runId, "support/route"))).toEqual(
    files("support/route", p.head, manifest(), implementation),
  );
  expect(await answer(source(p.port, runId, "support"))).toEqual(notFound);
});

test("a workflow's files are read at a run's commit, by its name below workflows/", async () => {
  const implementation = "export default () => ({ reviewed: true });\n";
  const flow = { "workflows/triage/review/task.yaml": manifest(), "workflows/triage/review/task.ts": implementation };
  const p = await pullServer({ ...base, ...flow });
  const { runId } = await p.server.engine.invoke("triage/review", {});
  expect(await answer(source(p.port, runId, "triage/review"))).toEqual(
    files("triage/review", p.head, manifest(), implementation),
  );
});

test("the route answers GET and HEAD, and lists them for any other method", async () => {
  const p = await pullServer();
  const { runId } = await p.server.engine.invoke("echo", {});
  const head = await source(p.port, runId, "echo", "HEAD");
  expect([head.status, head.text]).toEqual([200, ""]);
  const posted = await source(p.port, runId, "echo", "DELETE");
  expect([posted.status, posted.json, posted.headers.allow]).toEqual([
    405,
    { code: "method_not_allowed" },
    "GET, HEAD",
  ]);
});

/** A workspace that mounts `vendor/service`, a submodule whose task `echo` answers `v`. */
async function mounted() {
  const service = join(await scratch(), "service");
  init(service);
  const one = "export default () => ({ v: 'one' });\n";
  await put(service, { "echo/task.yaml": manifest(), "echo/task.ts": one });
  commit(service);
  const p = await pullServer({ ...base, "mounts.yaml": "bundle: { path: vendor/service }\n" }, undefined, root => {
    git(root, "submodule", "add", "-q", service, "vendor/service");
  });
  return { p, service, one };
}

test("a mounted task is read at the submodule commit the run's commit recorded, after a bump", async () => {
  const { p, service, one } = await mounted();
  const before = await p.server.engine.invoke("bundle/echo", {});
  const two = "export default () => ({ v: 'two' });\n";
  await put(service, { "echo/task.ts": two });
  commit(service);
  git(join(p.root, "vendor/service"), "pull", "-q");
  const bumped = await p.advance({});
  expect((await p.pull()).json).toMatchObject({ commit: bumped, changed: true });
  const after = await p.server.engine.invoke("echo", {});
  expect(await answer(source(p.port, before.runId, "bundle/echo"))).toEqual(
    files("bundle/echo", p.head, manifest(), one),
  );
  expect(await answer(source(p.port, after.runId, "bundle/echo"))).toEqual(
    files("bundle/echo", bumped, manifest(), two),
  );
});

test("a commit the repository holds but can no longer load through is internal, not not_found", async () => {
  const { p } = await mounted();
  const { runId } = await p.server.engine.invoke("echo", {});
  await rm(join(p.root, ".git/modules"), { recursive: true });
  expect(await answer(source(p.port, runId, "echo"))).toEqual([500, { code: "internal" }]);
});

test("a run on a commit that history rewriting collected is not_found", async () => {
  const { root } = await repository(base);
  git(root, "checkout", "-q", "-b", "side");
  await put(root, echoing("side"));
  const side = commit(root);
  const old = await serveAt(root, "side");
  const { runId } = await old.server.engine.invoke("echo", {});
  await old.server.close({ graceMs: 0 });
  git(root, "checkout", "-q", "main");
  git(root, "branch", "-q", "-D", "side");
  git(root, "reflog", "expire", "--expire=now", "--all");
  git(root, "gc", "-q", "--prune=now");
  expect(() => git(root, "cat-file", "-e", side)).toThrow();
  const { port } = await serveAt(root, "main");
  expect((await call(port, "GET", "/runs/" + runId)).json).toMatchObject({ run: { commit: side } });
  expect(await answer(source(port, runId, "echo"))).toEqual(notFound);
});

test("a run that recorded no commit is not_found", async () => {
  const { root } = await repository(base);
  const tree = await serveAt(root);
  const { runId } = await tree.server.engine.invoke("echo", {});
  await tree.server.close({ graceMs: 0 });
  const { port } = await serveAt(root, "main");
  expect((await call(port, "GET", "/runs/" + runId)).json).toMatchObject({ run: { runId } });
  expect(await answer(source(port, runId, "echo"))).toEqual(notFound);
});

test("without --ref there is no such route, even for a run that recorded a commit", async () => {
  const { root, head } = await repository(base);
  const deployed = await serveAt(root, "main");
  const { runId } = await deployed.server.engine.invoke("echo", {});
  expect(await answer(source(deployed.port, runId, "echo"))).toEqual(
    files("echo", head, yaml, first["tasks/echo/task.ts"]),
  );
  await deployed.server.close({ graceMs: 0 });
  const { port } = await serveAt(root);
  expect((await call(port, "GET", "/runs/" + runId)).json).toMatchObject({ run: { commit: head } });
  expect(await answer(source(port, runId, "echo"))).toEqual(notFound);
  expect(await answer(source(port, runId, "echo", "DELETE"))).toEqual(notFound);
});
