import { expect, test } from "vitest";

import type { RunEvent } from "@quasit/api";

import { callTree } from "../../src/trace/call-tree.js";

const start = (id: string, name: string, extra: object = {}): RunEvent => ({
  type: "started",
  at: 100,
  invocationId: id,
  position: 0,
  name,
  driver: "typescript",
  revision: "r",
  input: { value: { id } },
  ...extra,
});
const finish = (id: string, at: number, extra: object = {}): RunEvent => ({
  type: "finished",
  at,
  invocationId: id,
  status: "succeeded",
  output: { value: { ok: true } },
  ...extra,
});

test("nests each call under the call that made it, in the order they started", () => {
  const events: RunEvent[] = [
    start("root", "support/route"),
    start("a", "support/get", { parentId: "root" }),
    start("a1", "tickets/get", { parentId: "a", driver: "host", revision: undefined }),
    finish("a1", 110),
    finish("a", 120),
    start("b", "support/classify", { parentId: "root", driver: "inference" }),
    finish("b", 150),
    finish("root", 160),
    { type: "ended", at: 160, status: "succeeded" },
  ];
  const [root, ...others] = callTree(events, "succeeded");
  expect(others).toEqual([]);
  expect(root?.children.map(call => call.name)).toEqual(["support/get", "support/classify"]);
  expect(root?.children[0]?.children.map(call => [call.name, call.task, call.driver])).toEqual([
    ["tickets/get", false, "host"],
  ]);
  expect([root?.status, root?.durationMs, root?.output]).toEqual(["succeeded", 60, { value: { ok: true } }]);
});

test("keeps a failure's code and the text its tool reported", () => {
  const events: RunEvent[] = [
    start("root", "support/route"),
    start("a", "tickets/route", { parentId: "root", driver: "host", revision: undefined }),
    finish("a", 105, { status: "failed", output: undefined, error: "tool", errorText: "Refused in a test run" }),
    finish("root", 110, { status: "failed", output: undefined, error: "tool" }),
  ];
  const child = callTree(events, "succeeded")[0]?.children[0];
  expect(child).toMatchObject({ status: "failed", error: "tool", errorText: "Refused in a test run" });
  expect(child?.output).toBeUndefined();
});

test("a call without its finish is running while the run is, and unfinished once it is not, ended or not", () => {
  const events: RunEvent[] = [start("root", "support/route"), start("a", "support/get", { parentId: "root" })];
  expect(callTree(events, "running")[0]?.children[0]?.status).toBe("running");
  // An interrupted run records no end, but is no longer running.
  expect(callTree(events, "failed")[0]?.children[0]).toMatchObject({ status: "unfinished" });
  const ended: RunEvent[] = [...events, { type: "ended", at: 200, status: "cancelled" }];
  expect(callTree(ended, "cancelled")[0]?.children[0]).toMatchObject({ status: "unfinished" });
  expect(callTree(ended, "cancelled")[0]?.children[0]?.durationMs).toBeUndefined();
});

test("an event of a type the page does not know is skipped, not taken for a finish", () => {
  const unknown = { type: "paused", at: 150, invocationId: "root", status: "succeeded" } as unknown as RunEvent;
  const [root] = callTree([start("root", "support/route"), unknown], "running");
  expect(root).toMatchObject({ status: "running" });
  expect(root?.durationMs).toBeUndefined();
});

test("keeps each call's test mode, its retries and its conversation", () => {
  const events: RunEvent[] = [
    start("root", "support/route"),
    start("p", "tickets/get", { parentId: "root", driver: "host", revision: undefined, mode: "pinned" }),
    start("m", "support/classify", { parentId: "root", driver: "inference", mode: "mocked" }),
    start("l", "kv/get", { parentId: "root", driver: "host", revision: undefined, mode: "live" }),
    start("r", "tickets/route", { parentId: "root", driver: "host", revision: undefined, mode: "refused" }),
    start("i", "support/look-up", { parentId: "root", driver: "inference" }),
    { type: "message", at: 101, invocationId: "i", message: { role: "user", text: "hello" } },
    { type: "retry", at: 102, invocationId: "i", reason: "validation" },
    start("i", "support/look-up", { parentId: "root", driver: "inference" }),
  ];
  const children = callTree(events, "succeeded")[0]?.children ?? [];
  expect(children.map(call => call.mode)).toEqual(["pinned", "mocked", "live", "refused", undefined]);
  expect(children[4]).toMatchObject({ messages: [{ role: "user", text: "hello" }], retries: ["validation"] });
});

test("keeps that a tool declared it only reads", () => {
  const events: RunEvent[] = [
    start("root", "support/route"),
    start("g", "kv/get", { parentId: "root", driver: "host", revision: undefined, readOnly: true }),
    start("s", "kv/set", { parentId: "root", driver: "host", revision: undefined }),
  ];
  const children = callTree(events, "succeeded")[0]?.children ?? [];
  expect(children.map(call => call.readOnly)).toEqual([true, undefined]);
});

test("keeps when a queued call was made and the usage each call reported", () => {
  const usage = { input: 3, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 4, complete: true };
  const events: RunEvent[] = [
    start("root", "support/route"),
    start("a", "support/classify", { parentId: "root", driver: "inference", queuedAt: 90 }),
    finish("a", 130, { usage }),
    finish("root", 140),
  ];
  const [root] = callTree(events, "succeeded");
  expect(root?.children[0]).toMatchObject({ queuedAt: 90, startedAt: 100, usage });
  expect(root?.queuedAt).toBeUndefined();
  expect(root?.usage).toBeUndefined();
});
