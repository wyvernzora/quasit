import { expect, test } from "vitest";

import { findCall } from "../src/failure.js";
import { callTree, type TokenUsage } from "../src/trace.js";
import { addUsage, requestNotes, subtreeUsage, usageRows } from "../src/usage.js";

import { corrected, inProgress } from "./traces.js";

const whole = { input: 850, output: 55, cacheRead: 0, cacheWrite: 0, totalTokens: 905, complete: true };

test("a call's own usage and its subtree's add each finish's report once", () => {
  const [root] = callTree(corrected, "succeeded");
  if (!root) throw new Error("Missing the root");
  expect(root.usage).toBeUndefined();
  expect(subtreeUsage(root)).toEqual(whole);
  const classify = findCall([root], "classify");
  expect(classify?.usage).toEqual(whole);
  const rows = usageRows(root.usage, subtreeUsage(root));
  expect(rows[0]).toEqual(["input", undefined, 850]);
  expect(rows.map(([key]) => key)).toEqual(["input", "output", "cacheRead", "cacheWrite", "totalTokens"]);
});

test("usage that no call reported stays absent, not zero", () => {
  const read = findCall(callTree(corrected, "succeeded"), "read");
  if (!read) throw new Error("Missing the read");
  expect(subtreeUsage(read)).toBeUndefined();
  expect(usageRows(undefined, undefined)).toEqual([]);
});

test("a subtree with a call still running, or a partial report, is incomplete", () => {
  const [root] = callTree(inProgress, "running");
  if (!root) throw new Error("Missing the root");
  expect(subtreeUsage({ ...root, usage: whole })).toEqual({ ...whole, complete: false });
  const partial: TokenUsage = { output: 5, reasoning: 3, complete: false };
  expect(addUsage(whole, partial)).toEqual({ ...whole, output: 60, reasoning: 3, complete: false });
  expect(addUsage(undefined, whole)).toEqual(whole);
  expect(addUsage(whole, { input: 1, complete: true })).toMatchObject({ input: 851, complete: false });
});

test("the trace counts no model requests, but the replies and provider retries it holds are noted", () => {
  const classify = findCall(callTree(corrected, "succeeded"), "classify");
  if (!classify) throw new Error("Missing the classifier");
  expect(requestNotes(classify)).toEqual({ replies: 3, provider: 0 });
  expect(requestNotes({ ...classify, retries: ["provider", "validation", "provider"] }).provider).toBe(2);
});

test("a trace whose end may be missing makes every subtree's usage incomplete", () => {
  const [root] = callTree(corrected, "succeeded");
  if (!root) throw new Error("Missing the root");
  expect(subtreeUsage(root, true)).toEqual({ ...whole, complete: false });
  expect(subtreeUsage(root, false)).toEqual(whole);
});
