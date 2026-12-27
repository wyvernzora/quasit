import { expect, test } from "vitest";

import { findCall } from "../src/failure.js";
import { noSources, sourceBlocked, sourceFor, sourceRefusal, sourceTask, withSource } from "../src/source.js";
import { callTree } from "../src/trace.js";

import { corrected, failedAfterEffect } from "./traces.js";

const calls = callTree(corrected, "succeeded");
const task = (id: string, roots = calls) => {
  const call = findCall(roots, id);
  if (!call) throw new Error("Missing " + id);
  return sourceTask(roots, call);
};

test("a task call shows its own task, and a host or connection call the task that made it", () => {
  expect(task("classify")).toEqual({ task: "support/classify-message", calledFrom: false });
  expect(task("lookup")).toEqual({ task: "support/look-up-policy", calledFrom: false });
  expect(task("read")).toEqual({ task: "support/get-ticket", calledFrom: true });
  const failed = callTree(failedAfterEffect, "failed");
  expect(task("write", failed)).toEqual({ task: "support/route-if-open", calledFrom: true });
  expect(task("get", failed)).toEqual({ task: "support/route-ticket", calledFrom: true });
  const [lone] = callTree([{ type: "started", at: 0, invocationId: "t", name: "kv/get", driver: "host" }], "running");
  expect(lone && sourceTask([lone], lone)).toBeUndefined();
});

test("a run under an overlay or without a commit says why it has no source before asking", () => {
  const run = { runId: "r", task: "t", startedAt: 0, status: "succeeded", origin: "request" as const };
  const commit = "a".repeat(40);
  expect(sourceBlocked({ ...run, commit })).toBeUndefined();
  expect(String(sourceBlocked(run))).toMatch(/pinned no commit: the server read a working tree/);
  expect(String(sourceBlocked({ ...run, commit, test: true, overlayDigest: "b".repeat(64) }))).toMatch(
    /under an overlay/,
  );
});

test("the server's refusal is shown with what a not_found can mean", () => {
  expect(sourceRefusal("not_found")).toMatch(/^The server answered not_found: the repository no longer holds/);
  expect(sourceRefusal("internal")).toBe("The server answered internal.");
});

test("a task named like a property every object has finds only a source that was loaded for it", () => {
  for (const task of ["constructor", "toString", "__proto__", "hasOwnProperty"])
    expect(sourceFor(noSources, task)).toBeUndefined();
  const kept = withSource(withSource(noSources, "__proto__", { loading: true }), "constructor", { error: "internal" });
  expect([sourceFor(kept, "__proto__"), sourceFor(kept, "constructor")]).toEqual([
    { loading: true },
    { error: "internal" },
  ]);
  expect(sourceFor(kept, "toString")).toBeUndefined();
});
