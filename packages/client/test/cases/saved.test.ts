import { mkdir, readdir, readFile, symlink } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, test, vi } from "vitest";

import { caseText, parseCase } from "@quasit/catalog";
import { runCommand } from "@quasit/client";

import { capture, directory, run, runServer } from "../support/run-stub.js";

afterEach(() => {
  vi.restoreAllMocks();
});

let next = 0;

/** The start and the finish of one call, with the fields a trace records. */
function call(name: string, parent: string | undefined, input: object, end: object, extra: object = {}) {
  const invocationId = "i" + String(next++);
  return [
    {
      type: "started",
      at: 1,
      invocationId,
      ...(parent && { parentId: parent }),
      position: 0,
      name,
      ...extra,
      input: { value: input },
    },
    { type: "finished", at: 2, invocationId, ...end },
  ] as const;
}

const ok = (output: object) => ({ status: "succeeded", output: { value: output } });
const typescript = { driver: "typescript", revision: "v" };

/** A trace of a run whose root calls tools, tasks and an inference task, as the case's answers must reflect. */
function trace() {
  const [rootStart, rootEnd] = call("a/b", undefined, { id: 1 }, ok({ done: true }), typescript);
  const root = rootStart.invocationId;
  const [nestedStart, nestedEnd] = call("x/ts", root, { id: 1 }, ok({}), typescript);
  const [classifyStart, classifyEnd] = call("x/classify", root, { m: "x" }, ok({ c: "o" }), {
    driver: "inference",
    revision: "v",
  });
  const [underStart, underEnd] = call("x/policy", classifyStart.invocationId, {}, ok({}), typescript);
  return [
    rootStart,
    ...call("crm/get", root, { id: 1, n: 0 }, ok({ a: 1 }), { driver: "http", mode: "live" }),
    nestedStart,
    ...call("kv/get", nestedStart.invocationId, { k: 1 }, ok({ v: 1 }), { driver: "host", mode: "pinned" }),
    nestedEnd,
    classifyStart,
    ...call("y/lookup", classifyStart.invocationId, {}, ok({ p: 1 }), { driver: "mcp", mode: "live" }),
    // Every call beneath an answered call is left out, of a tool answered elsewhere or not.
    ...call("crm/get", classifyStart.invocationId, { id: 9 }, ok({ a: 9 }), { driver: "http", mode: "live" }),
    ...call("y/lookup", classifyStart.invocationId, { q: 1 }, ok({ p: 2 }), { driver: "mcp", mode: "live" }),
    underStart,
    ...call("y/read", underStart.invocationId, {}, ok({ r: 1 }), { driver: "mcp", mode: "live" }),
    underEnd,
    classifyEnd,
    // The same input in another key order, giving the same output, is recorded once and quietly.
    ...call("crm/get", root, { n: 0, id: 1 }, ok({ a: 1 }), { driver: "http", mode: "live" }),
    ...call("crm/get", root, { id: 1, n: 0 }, ok({ a: 2 }), { driver: "http", mode: "live" }),
    ...call("crm/put", root, { id: 1 }, { status: "failed", error: "tool" }, { driver: "http", mode: "refused" }),
    ...call("x/fixed", root, {}, ok({ z: 1 }), { ...typescript, mode: "mocked" }),
    ...call("crm/get", root, { id: 2 }, ok({ a: 3 }), { driver: "http", mode: "pinned" }),
    rootEnd,
    { type: "ended", at: 3, status: "succeeded" },
  ];
}

const task = { "tasks/a/b/task.yaml": "description: x\n" };

test("--save-case records each answered call once, on the input it received, and warns of what it cannot keep", async () => {
  const workspace = await directory({ ...task, "tasks/a/b/cases/first.json": "old" });
  const { url } = await runServer([[200, run("succeeded", trace())]]);
  // An existing case of that name is replaced.
  const args = ["a/b", "--server", url, "--workspace", workspace, "--save-case", "first"];
  const { status, error } = await capture(runCommand, args);
  const path = join(workspace, "tasks/a/b/cases/first.json");
  expect({ status, error }).toEqual({
    status: 0,
    error: [
      "Started the run r1",
      'Warning: "crm/get" answered one input differently in two calls, and the case answers both with the first',
      'Warning: a call of "crm/put" failed, and the case holds no answer for it',
      "Saved the case " + path,
    ],
  });
  const saved = {
    input: { id: 1 },
    live: [],
    answers: {
      "crm/get": [
        { input: { id: 1, n: 0 }, output: { a: 1 } },
        { input: { id: 2 }, output: { a: 3 } },
      ],
      "kv/get": [{ input: { k: 1 }, output: { v: 1 } }],
      "x/classify": [{ input: { m: "x" }, output: { c: "o" } }],
      "x/fixed": [{ input: {}, output: { z: 1 } }],
    },
    expect: { done: true },
  };
  expect(await readFile(path, "utf8")).toBe(caseText(saved));
});

test("--save-case after a run that did not succeed prints the run, refuses and writes nothing", async () => {
  const workspace = await directory(task);
  const { url } = await runServer([[200, run("failed", trace())]]);
  const result = await capture(runCommand, ["a/b", "--server", url, "--workspace", workspace, "--save-case", "x"]);
  expect(result.status).toBe(1);
  expect(result.log).toHaveLength(1);
  expect(result.error).toEqual(["Started the run r1", "The run did not succeed, so no case was saved"]);
  expect(await readdir(join(workspace, "tasks/a/b"))).toEqual(["task.yaml"]);
});

test.each([
  ["an incomplete trace", { ...run("succeeded", trace()), incompleteTail: true }],
  [
    "a redacted output",
    run(
      "succeeded",
      trace().map(event => (event.type === "finished" ? { ...event, output: { redacted: true } } : event)),
    ),
  ],
  ["no root call", run("succeeded", [])],
])("--save-case from %s fails without writing a case", async (_, answer) => {
  const workspace = await directory(task);
  const { url } = await runServer([[200, answer]]);
  const result = await capture(runCommand, ["a/b", "--server", url, "--workspace", workspace, "--save-case", "x"]);
  expect(result.error).toEqual(["Started the run r1", "The trace does not hold the inputs and outputs a case needs"]);
  expect(await readdir(join(workspace, "tasks/a/b"))).toEqual(["task.yaml"]);
});

test.each([
  [
    ["--save-case", "Bad"],
    'The case name "Bad" must be lowercase letters, digits, - and _, starting with a letter or digit',
  ],
  [["--save-case", "ok", "--workspace", "/nonexistent"], 'No task.yaml of "a/b" is under tasks/ of /nonexistent'],
])("--save-case with %j is refused before the run starts", async (extra, line) => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  expect(await capture(runCommand, ["a/b", ...extra])).toEqual({ status: 1, log: [], error: [line] });
  expect(fetching).not.toHaveBeenCalled();
});

/** Save a case of a run whose root `a/b` makes the calls given its ID, and resolve with what was printed and the case. */
async function saving(calls: (root: string) => readonly object[]) {
  const workspace = await directory(task);
  const [rootStart, rootEnd] = call("a/b", undefined, {}, ok({ done: true }), typescript);
  const events = [rootStart, ...calls(rootStart.invocationId), rootEnd, { type: "ended", at: 3, status: "succeeded" }];
  const { url } = await runServer([[200, run("succeeded", events)]]);
  const result = await capture(runCommand, ["a/b", "--server", url, "--workspace", workspace, "--save-case", "x"]);
  const path = join(workspace, "tasks/a/b/cases/x.json");
  return { ...result, path, text: await readFile(path, "utf8").catch(() => undefined) };
}

test("--save-case records a target whose name is a property of every object, such as constructor", async () => {
  const inference = { driver: "inference", revision: "v" };
  const saved = await saving(root => [
    ...call("constructor", root, { m: 1 }, ok({ c: 1 }), inference),
    ...call("toString", root, { m: 2 }, ok({ c: 2 }), inference),
  ]);
  expect(saved.status).toBe(0);
  expect(saved.text).toBe(
    caseText({
      input: {},
      live: [],
      answers: {
        constructor: [{ input: { m: 1 }, output: { c: 1 } }],
        toString: [{ input: { m: 2 }, output: { c: 2 } }],
      },
      expect: { done: true },
    }),
  );
});

/** A value whose deepest member lies `levels` levels below it. */
const deep = (levels: number): object => (levels === 1 ? { a: 1 } : { a: deep(levels - 1) });

test("--save-case saves a case that reads back when its values nest as deep as the TypeScript driver allows", async () => {
  const workspace = await directory(task);
  const [rootStart, rootEnd] = call("a/b", undefined, deep(64), ok(deep(64)), typescript);
  const pinned = call("kv/get", rootStart.invocationId, deep(64), ok(deep(64)), { driver: "host", mode: "pinned" });
  const events = [rootStart, ...pinned, rootEnd, { type: "ended", at: 3, status: "succeeded" }];
  const { url } = await runServer([[200, run("succeeded", events)]]);
  const result = await capture(runCommand, ["a/b", "--server", url, "--workspace", workspace, "--save-case", "x"]);
  expect(result.status).toBe(0);
  const text = await readFile(join(workspace, "tasks/a/b/cases/x.json"), "utf8");
  expect(parseCase(text)).toEqual({
    case: {
      input: deep(64),
      live: [],
      answers: { "kv/get": [{ input: deep(64), output: deep(64) }] },
      expect: deep(64),
    },
  });
});

test("--save-case refuses a case nested deeper than a case may nest, which another driver can record, and writes nothing", async () => {
  const saved = await saving(root => call("crm/get", root, {}, ok(deep(125)), { driver: "http", mode: "live" }));
  expect(saved.status).toBe(1);
  expect(saved.error).toEqual([
    "Started the run r1",
    "The case breaks the rule of a case, so no case was saved: Expected at most 128 nested levels",
  ]);
  expect(saved.text).toBeUndefined();
});

test("--save-case warns that a failed call is answered on replay by a later call of an equal input", async () => {
  const http = { driver: "http", mode: "live" };
  const saved = await saving(root => [
    ...call("crm/put", root, { id: 1 }, { status: "failed", error: "tool" }, http),
    ...call("crm/put", root, { id: 1 }, ok({ put: true }), http),
    ...call("crm/put", root, { id: 2 }, { status: "failed", error: "tool" }, http),
  ]);
  expect(saved.error).toEqual([
    "Started the run r1",
    'Warning: a call of "crm/put" failed, and the case answers it with the output of a call of an equal input',
    'Warning: a call of "crm/put" failed, and the case holds no answer for it',
    "Saved the case " + saved.path,
  ]);
  expect(saved.text).toContain('"put": true');
});

test("--save-case warns when replaying the case sends more than the server reads by default", async () => {
  const big = "x".repeat(1_048_576);
  const http = { driver: "http", mode: "live" };
  const small = await saving(root => call("crm/get", root, {}, ok({ big: big.slice(0, 1_048_400) }), http));
  expect(small.error).toEqual(["Started the run r1", "Saved the case " + small.path]);
  const large = await saving(root => call("crm/get", root, {}, ok({ big }), http));
  expect(large.error[1]).toMatch(
    /^Warning: replaying the case sends 10486\d\d bytes, more than 1,048,576, so the server's limits.maxBytes must allow it$/,
  );
  expect(large.error).toHaveLength(3);
});

test.each([
  ["the case file", "tasks/a/b/cases/x.json"],
  ["the cases directory", "tasks/a/b/cases"],
])("--save-case writes nothing through a symbolic link as %s", async (_, linked) => {
  const outside = await directory({ "tasks/a/b/cases/x.json": "outside\n" });
  const workspace = await directory(task);
  await mkdir(join(workspace, linked, ".."), { recursive: true });
  await symlink(join(outside, linked), join(workspace, linked));
  const { url } = await runServer([[200, run("succeeded", trace())]]);
  const result = await capture(runCommand, ["a/b", "--server", url, "--workspace", workspace, "--save-case", "x"]);
  expect(result.status).toBe(1);
  expect(result.error.at(-1)).toBe("The case " + join(workspace, "tasks/a/b/cases/x.json") + " could not be written");
  expect(await readFile(join(outside, "tasks/a/b/cases/x.json"), "utf8")).toBe("outside\n");
});

test("--save-case into a task directory that is a symbolic link is refused before the run starts", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  const outside = await directory(task);
  const workspace = await directory({});
  await mkdir(join(workspace, "tasks/a"), { recursive: true });
  await symlink(join(outside, "tasks/a/b"), join(workspace, "tasks/a/b"));
  const result = await capture(runCommand, ["a/b", "--workspace", workspace, "--save-case", "x"]);
  expect(result).toEqual({
    status: 1,
    log: [],
    error: [join(workspace, "tasks/a/b") + " is a symbolic link or no directory"],
  });
  expect(fetching).not.toHaveBeenCalled();
  expect(await readdir(join(outside, "tasks/a/b"))).toEqual(["task.yaml"]);
});

test("--save-case into a directory whose manifest names another task is refused before the run starts", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Sent"));
  const workspace = await directory({ "tasks/a/b/task.yaml": "name: other\ndescription: x\n" });
  expect(await capture(runCommand, ["a/b", "--workspace", workspace, "--save-case", "x"])).toEqual({
    status: 1,
    log: [],
    error: [`The task.yaml in ${join(workspace, "tasks/a/b")} names another task than "a/b"`],
  });
  expect(fetching).not.toHaveBeenCalled();
  expect(await readdir(join(workspace, "tasks/a/b"))).toEqual(["task.yaml"]);
});
