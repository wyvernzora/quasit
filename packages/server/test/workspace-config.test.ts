import { expect, test, vi } from "vitest";

import { codes } from "@quasit/core";
import { openServer } from "@quasit/server";

import { fakeInference, inference, serve, serverWorkspace } from "./server-workspace.js";

const files = { "tasks/big/task.yaml": inference("fake/now"), "tasks/big/task.md": "Answer.\n" };
/** Over the default byte budget of 64 MiB. */
const big = { text: "x".repeat(67200000) };

test.each([
  ["a non-mapping document", "- limits\n", "Expected an object at /"],
  ["a scalar document", "true\n", "Expected an object at /"],
  ["an unknown top-level key", "retention: all\n", "Unknown field /retention"],
  ["an unknown limit", "limits: { maxRuns: 3 }\n", "Unknown field /limits/maxRuns"],
  ["limits that are not a mapping", "limits: [1]\n", "Expected an object at /limits"],
  ["a string limit", 'limits: { maxTokens: "4000000" }\n', "Expected a nonnegative safe integer at /limits/maxTokens"],
  ["a fractional limit", "limits: { timeoutMs: 1.5 }\n", "Expected a nonnegative safe integer at /limits/timeoutMs"],
  ["a negative limit", "limits: { maxBytes: -1 }\n", "Expected a nonnegative safe integer at /limits/maxBytes"],
  [
    "an unsafe limit",
    "limits: { maxBytes: 9007199254740992 }\n",
    "Expected a nonnegative safe integer at /limits/maxBytes",
  ],
  ["a null limit", "limits: { maxDepth: }\n", "Expected a nonnegative safe integer at /limits/maxDepth"],
  ["a string capture flag", "captureConversation: yes\n", "Expected a boolean at /captureConversation"],
  ["zero sessions", "maxSessions: 0\n", "Expected an integer from 1 to 2147483647 at /maxSessions"],
  ["fractional sessions", "maxSessions: 1.5\n", "Expected an integer from 1 to 2147483647 at /maxSessions"],
  ["too many sessions", "maxSessions: 2147483648\n", "Expected an integer from 1 to 2147483647 at /maxSessions"],
  ["a string session cap", 'maxSessions: "8"\n', "Expected an integer from 1 to 2147483647 at /maxSessions"],
  ["a null session cap", "maxSessions:\n", "Expected an integer from 1 to 2147483647 at /maxSessions"],
  ["a null capture flag", "captureConversation:\n", "Expected a boolean at /captureConversation"],
  ["a duplicate key", "limits:\n  maxDepth: 2\n  maxDepth: 3\n", "Invalid YAML (DUPLICATE_KEY) at line 3, column 3"],
  ["an alias", "limits: &l { maxDepth: 2 }\ncaptureConversation: *l\n", "Alias resolution is disabled"],
  ["a custom tag", "captureConversation: !secret true\n", "Invalid YAML (TAG_RESOLVE_FAILED) at line 1, column 22"],
  ["a syntax error", "limits: { maxDepth: 2\n", "at line 2, column 1"],
])("start-up fails for %s", async (_, source, message) => {
  const workspace = await serverWorkspace({ ...files, "quasit.yaml": source });
  const open = vi.fn(() => Promise.resolve(fakeInference().driver));
  const opened = openServer({ workspace, memory: true, env: {}, inference: open });
  await expect(opened).rejects.toThrow("quasit.yaml: ");
  await expect(opened).rejects.toThrow(message);
  expect(open).not.toHaveBeenCalled();
});

test.each([
  ["a path that leaves the tasks", "onFailure: ../big\n", "No task named ../big at /onFailure"],
  ["an empty part", "onFailure: ops//notify\n", "No task named ops//notify at /onFailure"],
  ["an empty name", 'onFailure: ""\n', "No task named  at /onFailure"],
  ["a part with a space", "onFailure: ops/send notice\n", "No task named ops/send notice at /onFailure"],
  ["a number", "onFailure: 5\n", "Expected a task name at /onFailure"],
  ["a list", "onFailure: [big]\n", "Expected a task name at /onFailure"],
  ["a null", "onFailure:\n", "Expected a task name at /onFailure"],
  ["a task that does not exist", "onFailure: ops/notify\n", "No task named ops/notify at /onFailure"],
  ["an unknown key beside it", "onFailure: big\nonSuccess: big\n", "Unknown field /onSuccess"],
])("start-up fails for an onFailure with %s, naming the key", async (_, source, message) => {
  const workspace = await serverWorkspace({ ...files, "quasit.yaml": source });
  const open = vi.fn(() => Promise.resolve(fakeInference().driver));
  const opened = openServer({ workspace, memory: true, env: {}, inference: open });
  await expect(opened).rejects.toMatchObject({ code: codes.invalid, message: "quasit.yaml: " + message });
  expect(open).not.toHaveBeenCalled();
});

test("an onFailure that names a task in the workspace opens the server", async () => {
  const workspace = await serverWorkspace({ ...files, "quasit.yaml": "onFailure: big\n" });
  const { server } = await serve(workspace);
  expect(server.tasks).toBe(1);
});

test.each([
  ["a duplicate key", "key: FAKE_SECRET\nkey: x\n", "Invalid YAML (DUPLICATE_KEY) at line 2, column 1"],
  ["an unresolved tag", "key: !secret FAKE_SECRET\n", "Invalid YAML (TAG_RESOLVE_FAILED) at line 1, column 6"],
  ["an unclosed flow mapping", "key: { a: FAKE_SECRET\n", "Invalid YAML (BAD_INDENT) at line 2, column 1"],
])("%s is reported by code and position without quoting the file", async (_, source, problem) => {
  const workspace = await serverWorkspace({ ...files, "quasit.yaml": source });
  const opened = openServer({
    workspace,
    memory: true,
    env: {},
    inference: () => Promise.resolve(fakeInference().driver),
  });
  await expect(opened).rejects.toMatchObject({ code: codes.invalid, message: "quasit.yaml: " + problem });
});

test.each([
  ["no file", undefined],
  ["an empty file", ""],
  ["a file of comments", "# defaults\n"],
])("with %s the default ceilings apply", async (_, source) => {
  const workspace = await serverWorkspace(source === undefined ? files : { ...files, "quasit.yaml": source });
  const { server, fake } = await serve(workspace);
  await expect(server.engine.invoke("big", big)).rejects.toMatchObject({ code: codes.limit });
  await expect(server.engine.invoke("big", {})).resolves.toMatchObject({ output: {} });
  expect(fake.captured).toEqual([false]);
});

test("limits from quasit.yaml raise the ceilings and a manifest is still held to its own", async () => {
  const workspace = await serverWorkspace({
    ...files,
    "tasks/small/task.yaml": inference("fake/now", "limits: { maxBytes: 1000 }\n"),
    "tasks/small/task.md": "Answer.\n",
    "quasit.yaml": "limits:\n  maxBytes: 70000000\n",
  });
  const { server } = await serve(workspace);
  await expect(server.engine.invoke("big", big)).resolves.toMatchObject({ output: {} });
  await expect(server.engine.invoke("small", big)).rejects.toMatchObject({ code: codes.limit });
  await expect(server.engine.invoke("small", { text: "x".repeat(2000) })).rejects.toMatchObject({ code: codes.limit });
  await expect(server.engine.invoke("small", {})).resolves.toMatchObject({ output: {} });
});

test("a limit other than maxBytes from quasit.yaml reaches the engine", async () => {
  const workspace = await serverWorkspace({
    "tasks/hold/task.yaml": inference("fake/hold"),
    "tasks/hold/task.md": "Wait.\n",
    "quasit.yaml": "limits: { timeoutMs: 50 }\n",
  });
  const { server } = await serve(workspace);
  const held = new Promise(resolve => setTimeout(resolve, 1000, "still held after a second"));
  await expect(Promise.race([server.engine.invoke("hold", {}), held])).rejects.toMatchObject({ code: codes.timeout });
});

test.each([
  ["nothing set", undefined, {}],
  ["only other limits", "limits: { maxBytes: 5, maxDepth: 2 }\n", {}],
  [
    "limits above the driver's defaults",
    "limits: { timeoutMs: 3600000, maxModelRequests: 20000, maxToolCalls: 200000 }\n",
    { limits: { timeoutMs: 3600000, maxTurns: 20000, maxToolCalls: 200000 } },
  ],
  [
    "limits below the driver's defaults",
    "limits: { timeoutMs: 1000, maxModelRequests: 3, maxToolCalls: 0 }\n",
    { limits: { timeoutMs: 1800000, maxTurns: 10000, maxToolCalls: 100000 } },
  ],
  [
    "a limit above the driver's maximum",
    "limits: { maxModelRequests: 9007199254740991 }\n",
    { limits: { maxTurns: 2147483647 } },
  ],
  ["one session", "maxSessions: 1\n", { maxSessions: 1 }],
  [
    "the largest session cap and a limit",
    "maxSessions: 2147483647\nlimits: { maxToolCalls: 200000 }\n",
    { limits: { maxToolCalls: 200000 }, maxSessions: 2147483647 },
  ],
])("with %s the inference driver receives the matching ceilings", async (_, source, options) => {
  const workspace = await serverWorkspace(source === undefined ? files : { ...files, "quasit.yaml": source });
  const open = vi.fn(() => Promise.resolve(fakeInference().driver));
  const server = await openServer({ workspace, memory: true, env: {}, inference: open });
  await server.close({ graceMs: 0 });
  expect(open.mock.calls).toEqual([[options]]);
});
