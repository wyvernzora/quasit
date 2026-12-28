import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { runCommand, runUsage, waitForRun } from "@quasit/client";

import { capture, directory, run, runServer } from "../support/run-stub.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const task = { "tasks/a/b/task.yaml": "description: x\n" };

test("a run is always a test run: it is posted, its ID printed, read until it ends and printed, exiting 0", async () => {
  const finished = run("succeeded", [{ type: "ended", at: 2, status: "succeeded" }]);
  const { url, asked, bodies } = await runServer([
    [200, run("running")],
    [200, finished],
  ]);
  const workspace = await directory(task);
  const result = await capture(runCommand, ["a/b", "--server", url, "--workspace", workspace]);
  expect(result).toEqual({ status: 0, log: [JSON.stringify(finished, null, 2)], error: ["Started the run r1"] });
  expect(bodies).toEqual([{ task: "a/b", input: {}, test: {} }]);
  expect(asked).toEqual(["GET /commit", "POST /runs", "GET /runs/r1", "GET /runs/r1"]);
});

test("a run that did not succeed is printed with its trace and exits 1, the terminal controls in it escaped", async () => {
  const failed = run("failed", [{ type: "ended", at: 2, status: "failed", error: "tool\u009b" }]);
  const { url } = await runServer([[200, failed]]);
  const { status, log } = await capture(runCommand, ["a/b", "--server", url]);
  expect(status).toBe(1);
  expect(log[0]).toContain("tool\\u009b");
  expect(JSON.parse(log[0] ?? "")).toEqual(failed);
});

test("--case gives the input, the live targets and the answers, and each --live adds a target", async () => {
  const answers = { "x/y": [{ input: { a: 1 }, output: { b: 2 } }] };
  const saved = { input: { id: "T-1" }, live: ["x/z"], answers, expect: { ok: true } };
  const workspace = await directory({
    "tasks/a/b/task.yaml": "description: x\n",
    "tasks/a/b/cases/first.json": JSON.stringify(saved),
  });
  const { url, bodies } = await runServer([[200, run("succeeded")]]);
  const args = ["a/b", "--server", url, "--workspace", workspace, "--case", "first"];
  expect((await capture(runCommand, [...args, "--live", "k/*", "--live", "q/r"])).status).toBe(0);
  expect((await capture(runCommand, [...args, "--input", '{"id":"T-2"}'])).status).toBe(0);
  const file = join(workspace, "input.json");
  await writeFile(file, '{"id":"T-3"}');
  expect((await capture(runCommand, [...args, "--input-file", file])).status).toBe(0);
  expect(bodies).toEqual([
    { task: "a/b", input: { id: "T-1" }, test: { live: ["x/z", "k/*", "q/r"], answers } },
    { task: "a/b", input: { id: "T-2" }, test: { live: ["x/z"], answers } },
    { task: "a/b", input: { id: "T-3" }, test: { live: ["x/z"], answers } },
  ]);
});

test.each([
  [[]],
  [["a/b", "c/d"]],
  [["a/b", "--input", "{}", "--input-file", "f"]],
  [["a/b", "--bogus"]],
  [["a/b", "--case"]],
])("the arguments %j print the usage and send nothing", async args => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  expect(await capture(runCommand, args)).toEqual({ status: 1, log: [], error: [runUsage] });
  expect(fetching).not.toHaveBeenCalled();
});

test.each([
  [["--input", "[1]"], "--input is not a JSON object"],
  [["--input", "{"], "--input is not a JSON object"],
  [["--input", '{"n":[1e400]}'], "--input holds a number too large to be finite"],
  [["--case", ""], 'The case name "" must be lowercase letters, digits, - and _, starting with a letter or digit'],
  [
    ["--case", "Bad"],
    'The case name "Bad" must be lowercase letters, digits, - and _, starting with a letter or digit',
  ],
  [
    ["--case", "../x"],
    'The case name "../x" must be lowercase letters, digits, - and _, starting with a letter or digit',
  ],
])("the arguments %j are refused before anything is sent", async (extra, line) => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  const workspace = await directory(task);
  const result = await capture(runCommand, ["a/b", "--workspace", workspace, ...extra]);
  expect(result).toEqual({ status: 1, log: [], error: [line] });
  expect(fetching).not.toHaveBeenCalled();
});

test("a case that is missing, malformed or of a task that has no directory is named and nothing is sent", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  const workspace = await directory({
    ...task,
    "tasks/a/b/cases/bad.json": '{"inputs":{}}',
    "workflows/a/c/task.yaml": "description: x\n",
    "workflows/a/c/cases/bad.json": "{}",
  });
  const path = join(workspace, "tasks/a/b/cases");
  const failing = async (args: string[]) => (await capture(runCommand, [...args, "--workspace", workspace])).error;
  expect(await failing(["a/b", "--case", "none"])).toEqual([`The case ${path}/none.json could not be read`]);
  expect(await failing(["a/b", "--case", "bad"])).toEqual([
    `The case ${path}/bad.json is not a case: Unknown member "inputs"`,
  ]);
  expect(await failing(["a/c", "--case", "bad"])).toEqual([`No task.yaml of "a/c" is under tasks/ of ${workspace}`]);
  expect(await failing(["../tasks/a/b", "--case", "bad"])).toEqual([
    `No task.yaml of "../tasks/a/b" is under tasks/ of ${workspace}`,
  ]);
  expect(fetching).not.toHaveBeenCalled();
});

test("an input file holding a number too large to be finite is refused before anything is sent", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  const workspace = await directory({ ...task, "in.json": '{"n":-1e400}' });
  const file = join(workspace, "in.json");
  expect(await capture(runCommand, ["a/b", "--workspace", workspace, "--input-file", file])).toEqual({
    status: 1,
    log: [],
    error: [file + " holds a number too large to be finite"],
  });
  expect(fetching).not.toHaveBeenCalled();
});

test("a case of a directory whose manifest names another task is refused and nothing is sent", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  const workspace = await directory({
    "tasks/a/task.yaml": "name: b\ndescription: x\n",
    "tasks/a/cases/x.json": "{}",
    "tasks/c/task.yaml": "name: c\ndescription: x\n",
    "tasks/c/cases/x.json": "{}",
    "tasks/d/task.yaml": "name: [\n",
    "tasks/d/cases/x.json": "{}",
  });
  const failing = async (name: string) =>
    (await capture(runCommand, [name, "--case", "x", "--workspace", workspace])).error;
  expect(await failing("a")).toEqual([`The task.yaml in ${join(workspace, "tasks/a")} names another task than "a"`]);
  expect(fetching).not.toHaveBeenCalled();
  // A manifest that names its own task is read as usual, and the run is sent, as it is for a manifest that is not YAML,
  // which the server refuses.
  await failing("c");
  expect(fetching).toHaveBeenCalledTimes(1);
  await failing("d");
  expect(fetching).toHaveBeenCalledTimes(2);
});

test("a manifest naming another task is refused even when its keys collide under YAML's default schema", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  // The catalog reads keys as text, so "01" and "1" are two properties of task b, not one key given twice.
  const manifest = "name: b\ndescription: x\ninput:\n  type: object\n  properties:\n    01: {}\n    1: {}\n";
  const workspace = await directory({ "tasks/a/task.yaml": manifest, "tasks/a/cases/x.json": "{}" });
  const { error } = await capture(runCommand, ["a", "--case", "x", "--workspace", workspace]);
  expect(error).toEqual([`The task.yaml in ${join(workspace, "tasks/a")} names another task than "a"`]);
  expect(fetching).not.toHaveBeenCalled();
});

test.each([
  ["the case file", "tasks/a/b/cases/x.json"],
  ["the cases directory", "tasks/a/b/cases"],
  ["the task directory", "tasks/a/b"],
  ["a directory above the task", "tasks/a"],
])("--case reads nothing through a symbolic link as %s", async (_, linked) => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  const outside = await directory({ "tasks/a/b/task.yaml": "description: x\n", "tasks/a/b/cases/x.json": "{}" });
  const workspace = await directory(linked.startsWith("tasks/a/b/") ? task : {});
  const parent = join(workspace, linked, "..");
  await mkdir(parent, { recursive: true });
  await symlink(join(outside, linked), join(workspace, linked));
  const { error } = await capture(runCommand, ["a/b", "--case", "x", "--workspace", workspace]);
  expect(error).toHaveLength(1);
  expect(error[0]).toMatch(/could not be read$|is a symbolic link or no directory$/);
  expect(fetching).not.toHaveBeenCalled();
});

test("a read that fails is tried again, and only five failures in a row end the command, naming the run", async () => {
  // Three failures, a read that counts them out, then two more: a reply that is not a run fails a read too.
  const unavailable = [503, { code: "unavailable" }] as const;
  const flaky = await runServer([
    unavailable,
    [200, {}],
    unavailable,
    [200, run("running")],
    unavailable,
    unavailable,
    [200, run("succeeded")],
  ]);
  expect((await capture(runCommand, ["a/b", "--server", flaky.url])).status).toBe(0);
  expect(flaky.asked.length).toBe(9);
  const down = await runServer([
    [200, run("running")],
    [503, { code: "unavailable" }],
  ]);
  const result = await capture(runCommand, ["a/b", "--server", down.url]);
  expect(result).toEqual({
    status: 1,
    log: [],
    error: [
      "Started the run r1",
      "The run r1 could not be read 5 times in a row, and may still be running: The server answered 503 unavailable",
    ],
  });
  expect(down.asked.length).toBe(8);
  // The reads back off, so the two waits take several seconds.
}, 30_000);

test("the reads start 100 ms apart and back off to two seconds", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const at: number[] = [];
  let reads = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    at.push(Date.now());
    const body = JSON.stringify(run(++reads < 9 ? "running" : "succeeded"));
    return Promise.resolve(new Response(body, { headers: { "content-type": "application/json" } }));
  });
  const waiting = waitForRun("http://127.0.0.1:1", "r1");
  await vi.runAllTimersAsync();
  expect((await waiting).run.status).toBe("succeeded");
  expect(at.slice(1).map((time, index) => time - (at[index] ?? 0))).toEqual([
    100, 200, 400, 800, 1600, 2000, 2000, 2000,
  ]);
});

test.each([
  [[202, { runId: "a b" }], "The server's answer is not a started run"],
  [[200, { runId: "r1" }], "The server answered 200"],
  [[400, { code: "invalid", member: "/test/live/0" }], "The server answered 400 invalid"],
] as const)("a start answered %j fails the command", async (started, line) => {
  const { url, asked } = await runServer([[200, run("succeeded")]], started);
  expect(await capture(runCommand, ["a/b", "--server", url])).toEqual({ status: 1, log: [], error: [line] });
  expect(asked).toEqual(["GET /commit", "POST /runs"]);
});
