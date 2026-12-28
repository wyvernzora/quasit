import { once } from "node:events";
import { symlink } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { testCommand, testUsage } from "@quasit/client";

import { capture, directory } from "../support/run-stub.js";

afterEach(() => {
  vi.restoreAllMocks();
});

type Outcome = (body: { task: string; input: object }) => { status: string; events: object[] };

/** A server that starts each run with the next ID and answers its reads with what `outcome` makes of its body. */
async function casesServer(outcome: Outcome) {
  const bodies: { task: string; input: object; test: object }[] = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      const send = (status: number, body: unknown) =>
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (request.url === "/commit") {
        return void send(200, {});
      }
      if (request.method === "POST") {
        bodies.push(JSON.parse(text) as (typeof bodies)[number]);
        return void send(202, { runId: "r" + String(bodies.length) });
      }
      const index = Number(request.url?.slice("/runs/r".length)) - 1;
      const body = bodies[index];
      if (!body) {
        return void send(404, { code: "not_found" });
      }
      const { status, events } = outcome(body);
      send(200, { run: { runId: "r" + String(index + 1), task: body.task, startedAt: 1, status }, events });
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    server.close();
    if (server.listening) {
      await once(server, "close");
    }
  });
  return { url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, bodies };
}

/** A run that succeeded with `output` from its root. */
const succeeded = (output: object) => ({
  status: "succeeded",
  events: [
    {
      type: "started",
      at: 1,
      invocationId: "root",
      position: 0,
      name: "t",
      driver: "typescript",
      input: { value: {} },
    },
    { type: "finished", at: 2, invocationId: "root", status: "succeeded", output: { value: output } },
    { type: "ended", at: 3, status: "succeeded" },
  ],
});

const yaml = "description: x\n";
const saved = (value: object) => JSON.stringify(value);

test("every case under tasks/ is replayed in order, with its input and answers and nothing live", async () => {
  const answers = { "x/y": [{ input: { a: 1 }, output: { b: 2 } }] };
  const outside = await directory({ "t/task.yaml": yaml, "t/cases/far.json": "{}" });
  const workspace = await directory({
    "tasks/a/b/task.yaml": yaml,
    "tasks/a/b/cases/two.json": saved({ input: { n: 2 }, expect: { b: 1, a: [1] } }),
    "tasks/a/b/cases/one.json": saved({ input: { n: 1 }, live: ["x/*"], answers }),
    "tasks/a/b/cases/notes.txt": "not a case",
    "tasks/a/b/fixtures/data.json": "{}",
    "tasks/a/b/cases/deeper/three.json": "{}",
    "tasks/ns/cases/not-a-task.json": "{}",
    "tasks/w/task.yaml": yaml,
    "tasks/w/cases/x.json": "{}",
    "workflows/v/task.yaml": yaml,
    "workflows/v/cases/y.json": "{}",
    "vendor/m/tasks/m/task.yaml": yaml,
    "vendor/m/tasks/m/cases/mounted.json": "{}",
  });
  await symlink(outside, join(workspace, "tasks/a/link"));
  await symlink(join(outside, "t"), join(workspace, "tasks/linked"));
  const { url, bodies } = await casesServer(() => succeeded({ a: [1], b: 1 }));
  expect(await capture(testCommand, ["--server", url, "--workspace", workspace])).toEqual({
    status: 0,
    log: ["ok a/b one", "ok a/b two", "ok w x"],
    error: [],
  });
  expect(bodies).toEqual([
    { task: "a/b", input: { n: 1 }, test: { answers } },
    { task: "a/b", input: { n: 2 }, test: {} },
    { task: "w", input: {}, test: {} },
  ]);
});

test("a failed run, another output and a bad case file each fail their case, and the others still run", async () => {
  const workspace = await directory({
    "tasks/a/task.yaml": yaml,
    "tasks/a/cases/fails.json": saved({ input: { fail: true } }),
    "tasks/a/cases/differs.json": saved({ expect: { queue: "orders" } }),
    "tasks/a/cases/malformed.json": saved({ inputs: {} }),
    "tasks/a/cases/Upper.json": "{}",
    "tasks/a/cases/passes.json": saved({ expect: { queue: "review" } }),
  });
  const failed = {
    status: "failed",
    events: [
      { type: "started", at: 1, invocationId: "root", position: 0, name: "a", driver: "typescript" },
      {
        type: "started",
        at: 1,
        invocationId: "c",
        parentId: "root",
        position: 0,
        name: "crm/put",
        driver: "http",
        mode: "refused",
      },
      { type: "finished", at: 2, invocationId: "c", status: "failed", error: "tool" },
      { type: "finished", at: 2, invocationId: "root", status: "failed", error: "tool" },
      { type: "ended", at: 3, status: "failed", error: "tool" },
    ],
  };
  const { url } = await casesServer(({ input }) => ("fail" in input ? failed : succeeded({ queue: "review" })));
  const path = join(workspace, "tasks/a/cases");
  expect(await capture(testCommand, ["--server", url, "--workspace", workspace])).toEqual({
    status: 1,
    log: [
      "FAIL a Upper",
      '  The case name "Upper" must be lowercase letters, digits, - and _, starting with a letter or digit',
      "FAIL a differs",
      "  The run r1 gave another output",
      '  expected {"queue":"orders"}',
      '  actual   {"queue":"review"}',
      "FAIL a fails",
      '  The run r2 failed with tool at "crm/put"',
      "FAIL a malformed",
      `  The case ${path}/malformed.json is not a case: Unknown member "inputs"`,
      "ok a passes",
    ],
    error: [],
  });
});

test("named tasks replay only their cases, and a named task without one fails the command", async () => {
  const workspace = await directory({
    "tasks/a/task.yaml": yaml,
    "tasks/a/cases/one.json": "{}",
    "tasks/b/task.yaml": yaml,
    "tasks/b/cases/two.json": "{}",
  });
  const { url, bodies } = await casesServer(() => succeeded({}));
  const args = ["--server", url, "--workspace", workspace];
  expect(await capture(testCommand, ["b", ...args])).toEqual({ status: 0, log: ["ok b two"], error: [] });
  expect(await capture(testCommand, ["b", "c", ...args])).toEqual({
    status: 1,
    log: ["ok b two"],
    error: ['No case was found for "c"'],
  });
  expect(bodies.map(({ task }) => task)).toEqual(["b", "b"]);
});

test("a named task without a case asks the server for nothing, since no case needs the checkout's changes", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  const workspace = await directory({ "tasks/a/task.yaml": yaml, "tasks/a/cases/one.json": "{}" });
  expect(await capture(testCommand, ["c", "--workspace", workspace])).toEqual({
    status: 1,
    log: [],
    error: ['No case was found for "c"'],
  });
  expect(fetching).not.toHaveBeenCalled();
});

test("a workspace named through a symbolic link is searched where it resolves, as git reads it", async () => {
  const workspace = await directory({ "tasks/a/task.yaml": yaml, "tasks/a/cases/one.json": "{}" });
  const outer = await directory({});
  await symlink(join(workspace, "tasks"), join(outer, "link"));
  const { url } = await casesServer(() => succeeded({}));
  // `link/..` is the workspace once the link is resolved, and `outer` when the path is read as text.
  const args = ["--server", url, "--workspace", join(outer, "link") + "/.."];
  expect(await capture(testCommand, args)).toEqual({ status: 0, log: ["ok a one"], error: [] });
});

test("a workspace without a case exits 0 with a note and sends nothing", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  // A tasks/ that is a link is not searched, as the catalog refuses it, and workflows/ is not searched at all.
  const outside = await directory({ "w/task.yaml": yaml, "w/cases/far.json": "{}" });
  const workspace = await directory({ "workflows/w/task.yaml": yaml, "workflows/w/cases/x.json": "{}" });
  await symlink(outside, join(workspace, "tasks"));
  expect(await capture(testCommand, ["--workspace", workspace])).toEqual({
    status: 0,
    log: ["No case was found under tasks/"],
    error: [],
  });
  expect(await capture(testCommand, ["--bogus"])).toEqual({ status: 1, log: [], error: [testUsage] });
  expect(fetching).not.toHaveBeenCalled();
});

/** A run that failed with `code`, its root `root` and, when given, a call of `child` beneath it failing too. */
const failedWith = (code: string, child?: string) => ({
  status: "failed",
  events: [
    { type: "started", at: 1, invocationId: "root", position: 0, name: "root", driver: "typescript" },
    ...(child === undefined
      ? []
      : [
          { type: "started", at: 1, invocationId: "c", parentId: "root", position: 0, name: child, driver: "http" },
          { type: "finished", at: 2, invocationId: "c", status: "failed", error: "tool" },
        ]),
    { type: "finished", at: 2, invocationId: "root", status: "failed", error: code },
    { type: "ended", at: 3, status: "failed", error: code },
  ],
});

test("a run whose root fails without a failed call names no call", async () => {
  const workspace = await directory({ "tasks/a/task.yaml": yaml, "tasks/a/cases/x.json": "{}" });
  const { url } = await casesServer(() => failedWith("task"));
  expect((await capture(testCommand, ["--server", url, "--workspace", workspace])).log).toEqual([
    "FAIL a x",
    "  The run r1 failed with task",
  ]);
});

test("no control the server or the checkout sent reaches the terminal", async () => {
  const osc = "\u001b]0;x\u0007";
  const workspace = await directory({
    [`tasks/e${osc}/task.yaml`]: yaml,
    [`tasks/e${osc}/cases/c.json`]: "{}",
    [`tasks/e${osc}/cases/bad.json`]: "[",
  });
  const { url } = await casesServer(() => failedWith(osc, "x" + osc));
  const { log } = await capture(testCommand, ["--server", url, "--workspace", workspace]);
  expect(log).toEqual([
    String.raw`FAIL "e\u001b]0;x\u0007" bad`,
    `  The case ${workspace}/tasks/e` + String.raw`\u001b]0;x\u0007/cases/bad.json is not a case: Expected JSON`,
    String.raw`FAIL "e\u001b]0;x\u0007" c`,
    String.raw`  The run r1 failed at "x\u001b]0;x\u0007"`,
  ]);
});

test("a case of a directory whose manifest names another task fails, and the others still run", async () => {
  const workspace = await directory({
    "tasks/a/task.yaml": "name: b\ndescription: x\n",
    "tasks/a/cases/x.json": "{}",
    "tasks/c/task.yaml": yaml,
    "tasks/c/cases/x.json": "{}",
  });
  const { url, bodies } = await casesServer(() => succeeded({}));
  expect(await capture(testCommand, ["--server", url, "--workspace", workspace])).toEqual({
    status: 1,
    log: ["FAIL a x", `  The task.yaml in ${join(workspace, "tasks/a")} names another task than "a"`, "ok c x"],
    error: [],
  });
  expect(bodies.map(({ task }) => task)).toEqual(["c"]);
});

test("a case nested deeper than a case may nest fails alone, and the others still run", async () => {
  const deep = "[".repeat(10_000) + "]".repeat(10_000);
  const workspace = await directory({
    "tasks/a/task.yaml": yaml,
    "tasks/a/cases/deep.json": `{"input":{"x":${deep}}}`,
    "tasks/a/cases/fine.json": "{}",
  });
  const { url } = await casesServer(() => succeeded({}));
  const path = join(workspace, "tasks/a/cases/deep.json");
  expect(await capture(testCommand, ["--server", url, "--workspace", workspace])).toEqual({
    status: 1,
    log: ["FAIL a deep", `  The case ${path} is not a case: Expected at most 128 nested levels`, "ok a fine"],
    error: [],
  });
});
