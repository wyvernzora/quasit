import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";

import type { JsonObject, RunEvent } from "@quasit/core";
import { openServer } from "@quasit/server";

import { apiServer, call, runs, settledRun } from "../../support/api-workspace.js";
import { echoing, repository } from "../../support/ref-workspace.js";
import { connectionSettings, fakeInference, put, settingsFile, withServer } from "../../support/server-workspace.js";

// Each TypeScript run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const loose = "input: { type: object }\noutput: { type: object }\n";
const typescript = (tools = "") => `description: A task\ndriver: typescript\n${loose}${tools}`;
const files = {
  ...echoing("base"),
  "tasks/caller/task.yaml": typescript("tools:\n  - alias: echo\n    target: echo\n"),
  "tasks/caller/task.ts": "export default (input: object, { tools }: any) => tools.echo(input);\n",
  [settingsFile]: connectionSettings("crm:\n  driver: http\n  baseUrl: http://127.0.0.1:9\n"),
};
const replaced = { "tasks/echo/task.ts": echoing("overlay")["tasks/echo/task.ts"] };

const post = (port: number, body: object) => call(port, "POST", "/runs", JSON.stringify(body));
const answer = async (sent: ReturnType<typeof call>) => {
  const { status, json } = await sent;
  return { status, json };
};

/** Start a run, wait for its end and read it: its record and the output of its root, if it succeeded. */
async function ran(port: number, body: object) {
  const started = await post(port, body);
  expect(started.status).toBe(202);
  const { runId } = started.json as { runId: string };
  const { run, events } = (await settledRun(port, runId)).json as { run: JsonObject; events: RunEvent[] };
  const end = events.findLast(event => event.type === "finished");
  return { runId, run, events, output: end?.type === "finished" ? end.output?.value : undefined };
}

test("an overlay changes what its test run's whole call tree runs, and no other run sees it", async () => {
  const { port, server } = await apiServer(files, undefined, {}, { overlays: true });
  const overlaid = await ran(port, { task: "caller", input: { a: 1 }, test: {}, overlay: replaced });
  expect(overlaid.output).toEqual({ a: 1, from: "overlay" });
  expect(overlaid.run).toMatchObject({ status: "succeeded", test: true });
  for (const body of [
    { task: "caller", input: { a: 1 } },
    { task: "caller", input: { a: 1 }, test: {} },
  ]) {
    expect((await ran(port, body)).output).toEqual({ a: 1, from: "base" });
  }
  expect((await server.engine.invoke("caller", {})).output).toEqual({ from: "base" });
});

test("an overlaid run's calls follow its test plan: answered, live or run", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const bindings =
    "tools:\n  - alias: echo\n    target: echo\n  - alias: get\n    target: kv/get\n    with: { namespace: notes }\n";
  const probe = {
    "tasks/probe/task.yaml": typescript(bindings),
    "tasks/probe/task.ts":
      "export default async (_: object, { tools }: any) => ({ echoed: await tools.echo({}), got: await tools.get({ key: 'k' }) });\n",
  };
  const test = { live: ["kv/*"], answers: { echo: [{ output: { mocked: true } }] } };
  const { output, events } = await ran(port, { task: "probe", test, overlay: probe });
  expect(output).toEqual({ echoed: { mocked: true }, got: { found: false } });
  const starts = events.flatMap(event => (event.type === "started" ? [[event.name, event.mode]] : []));
  expect(starts).toEqual([
    ["probe", undefined],
    ["echo", "mocked"],
    ["kv/get", "live"],
  ]);
});

test("a task an overlay adds can be the root of its test run, and is unknown to every other run", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const added = {
    "tasks/added/task.yaml": typescript(),
    "tasks/added/task.ts": "export default () => ({ added: true });\n",
  };
  expect((await ran(port, { task: "added", test: {}, overlay: added })).output).toEqual({ added: true });
  expect(await answer(post(port, { task: "added", test: {} }))).toEqual({ status: 404, json: { code: "not_found" } });
});

test("a task an overlay deletes fails a binding to it as a missing target does", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const deleted = { "tasks/echo/task.yaml": null, "tasks/echo/task.ts": null };
  const { run, events } = await ran(port, { task: "caller", test: {}, overlay: deleted });
  expect(run).toMatchObject({ status: "failed" });
  expect(events.at(-1)).toMatchObject({ type: "ended", status: "failed", error: "unavailable" });
  expect(await answer(post(port, { task: "echo", test: {}, overlay: deleted }))).toEqual({
    status: 404,
    json: { code: "not_found" },
  });
});

test("an overlay without a test is refused, naming the member, and starts no run", async () => {
  const { port, server } = await apiServer(files, undefined, {}, { overlays: true });
  expect(await answer(post(port, { task: "echo", overlay: replaced }))).toEqual({
    status: 400,
    json: {
      code: "invalid",
      message: "body must have property test when property overlay is present",
      member: "/overlay",
    },
  });
  expect(await runs(server)).toEqual([]);
});

test("without --overlays a body with an overlay is refused before anything in it is read", async () => {
  const { port, server } = await apiServer(files);
  for (const body of [
    { task: "echo", test: {}, overlay: replaced },
    { task: "echo", overlay: {} },
    { task: 1, test: 1, other: 1, overlay: { "../escape": "x" } },
    { task: 1, overlay: 1 },
  ]) {
    expect(await answer(post(port, body))).toEqual({ status: 403, json: { code: "overlays_off" } });
  }
  expect(await runs(server)).toEqual([]);
});

test("an overlay the catalog refuses is answered with the catalog's message and starts no run", async () => {
  const { port, server } = await apiServer(files, undefined, {}, { overlays: true });
  const escaping = await answer(post(port, { task: "echo", test: {}, overlay: { "../escape": "x" } }));
  expect(escaping).toEqual({
    status: 400,
    json: { code: "invalid", message: 'Overlay "../escape": Expected a relative path with no empty, . or .. segment' },
  });
  const taken = { "tasks/crm/note/task.yaml": typescript(), "tasks/crm/note/task.ts": "export default () => ({});\n" };
  expect(await answer(post(port, { task: "echo", test: {}, overlay: taken }))).toEqual({
    status: 400,
    json: {
      code: "invalid",
      message: "tasks/crm/note/task.yaml: The task name crm/note is inside the namespace of a connection",
    },
  });
  expect(await runs(server)).toEqual([]);
});

test("an overlay that is no map of texts is refused for its shape, naming no path and no member", async () => {
  const { port, server } = await apiServer(files, undefined, {}, { overlays: true });
  for (const [overlay, message] of [
    [1, "body/overlay must be object"],
    [{ "tasks/planted/task.ts": 1 }, "body/overlay must be string,null"],
  ]) {
    expect(await answer(post(port, { task: "echo", test: {}, overlay }))).toEqual({
      status: 400,
      json: { code: "invalid", message },
    });
  }
  expect(await runs(server)).toEqual([]);
});

test("a load the working tree's own broken file refuses names it from the workspace root", async () => {
  const { port, workspace } = await apiServer(files, undefined, {}, { overlays: true });
  await put(workspace, {
    "tasks/broken/task.yaml": "description: [\n",
    "tasks/broken/task.ts": "export default () => ({});\n",
  });
  const got = await post(port, { task: "echo", test: {}, overlay: replaced });
  expect(got.status).toBe(400);
  expect(got.json).toEqual({
    code: "invalid",
    message: expect.stringMatching(/^tasks\/broken\/task\.yaml: /) as string,
  });
  expect(got.text).not.toContain(workspace);
});

test("history records an overlay's digest for its run alone, the same for the same entries in any order", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const two = {
    ...replaced,
    "tasks/extra/task.yaml": typescript(),
    "tasks/extra/task.ts": "export default () => ({});\n",
  };
  const reordered = Object.fromEntries(Object.entries(two).reverse());
  const digests = [];
  for (const overlay of [two, reordered, replaced]) {
    digests.push((await ran(port, { task: "echo", test: {}, overlay })).run.overlayDigest);
  }
  expect(digests[0]).toMatch(/^[0-9a-f]{64}$/);
  expect(digests[1]).toBe(digests[0]);
  expect(digests[2]).toMatch(/^[0-9a-f]{64}$/);
  expect(digests[2]).not.toBe(digests[0]);
  const plain = [await ran(port, { task: "echo" }), await ran(port, { task: "echo", test: {} })];
  for (const { run } of plain) {
    expect(Object.keys(run)).not.toContain("overlayDigest");
  }
  const { json } = await call(port, "GET", "/runs");
  const listed = (json as { runs: JsonObject[] }).runs;
  expect(listed.filter(run => "overlayDigest" in run)).toHaveLength(3);
});

test("the source of a run under an overlay is not found, and a run of the commit's own tasks has it", async () => {
  const { root } = await repository({ ...files });
  const server = await openServer({
    workspace: root,
    ref: "main",
    memory: true,
    env: {},
    apiPort: 0,
    overlays: true,
    inference: () => Promise.resolve(fakeInference().driver),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const port = server.apiPort ?? 0;
  const overlaid = await ran(port, { task: "echo", test: {}, overlay: replaced });
  const plain = await ran(port, { task: "echo", test: {} });
  // The run did record a commit, so the source is missing because of the overlay alone.
  expect(overlaid.run).toMatchObject({ commit: plain.run.commit, overlayDigest: expect.any(String) as string });
  expect(plain.run.commit).toMatch(/^[0-9a-f]{40}$/);
  const source = (runId: string) => answer(call(port, "GET", `/runs/${runId}/source/echo`));
  expect(await source(overlaid.runId)).toEqual({ status: 404, json: { code: "not_found" } });
  expect(await source(plain.runId)).toMatchObject({ status: 200, json: { task: "echo" } });
});

test("with --overlays a run's body may be as large as a check's, and without it the ceiling stays", async () => {
  const small = withServer(files, { limits: { maxBytes: 4096 } });
  const padding = "//" + "x".repeat(2 * 1048576) + "\n";
  const big = { "tasks/echo/task.ts": echoing("big")["tasks/echo/task.ts"] + padding };
  const on = await apiServer(small, undefined, {}, { overlays: true });
  expect((await ran(on.port, { task: "echo", test: {}, overlay: big })).output).toEqual({ from: "big" });
  const off = await apiServer(small);
  const over = JSON.stringify({ task: "echo", test: {}, input: { pad: "x".repeat(4096) } });
  const chunked = { "transfer-encoding": "chunked" };
  expect(await answer(call(off.port, "POST", "/runs", over, chunked))).toEqual({
    status: 413,
    json: { code: "limit" },
  });
  expect(await runs(off.server)).toEqual([]);
});

test("with --overlays a run's body may be as large as the workspace's ceiling when it is above a check's", async () => {
  const { port } = await apiServer(
    withServer(files, { limits: { maxBytes: 30000000 } }),
    undefined,
    {},
    {
      overlays: true,
    },
  );
  const json = JSON.stringify({ task: "echo", test: {}, overlay: replaced });
  // One byte past a check's ceiling of 26,214,400 bytes, padded with whitespace JSON ignores.
  const body = json.slice(0, -1) + " ".repeat(26_214_401 - json.length) + "}";
  const { status } = await call(port, "POST", "/runs", body, { "transfer-encoding": "chunked" });
  expect(status).toBe(202);
});

test("overlaid runs count under one task label, never under a name only an overlay has", async () => {
  const { port, server } = await apiServer(files, undefined, {}, { overlays: true, healthPort: 0 });
  const names = ["tmp/first-only", "tmp/second-only"];
  for (const name of names) {
    const overlay = {
      [`tasks/${name}/task.yaml`]: typescript(),
      [`tasks/${name}/task.ts`]: "export default () => ({});\n",
    };
    await ran(port, { task: name, test: {}, overlay });
  }
  await ran(port, { task: "echo", test: {}, overlay: replaced });
  await ran(port, { task: "echo" });
  const scrape = async () => (await fetch(`http://127.0.0.1:${String(server.healthPort)}/metrics`)).text();
  const counted = (text: string) =>
    [...text.matchAll(/^quasit_runs_total\{.*\} (\d+)$/gm)].reduce((sum, [, value]) => sum + Number(value), 0);
  let metrics = await scrape();
  while (counted(metrics) < 4) {
    await sleep(20);
    metrics = await scrape();
  }
  expect(metrics).toContain('quasit_runs_total{task="echo",outcome="succeeded"} 1');
  expect(metrics).toContain('quasit_runs_total{task="<overlay>",outcome="succeeded"} 3');
  for (const name of names) {
    expect(metrics).not.toContain(name);
  }
});
