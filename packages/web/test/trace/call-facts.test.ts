import { expect, test } from "vitest";

import {
  brief,
  callName,
  failureText,
  outcomeLine,
  writeBanner,
  writeNote,
  writes,
} from "../../src/trace/call-facts.js";
import type { Call } from "../../src/trace/call-tree.js";
import { treeMove } from "../../src/trace/tree-rows.js";

const call = (name: string, extra: Partial<Call> = {}): Call => ({
  ...{ id: name, name, driver: "http", task: false, status: "succeeded", startedAt: 0 },
  ...{ messages: [], retries: [], children: [] },
  ...extra,
});

test("a tool call writes unless it declared it only reads, or a test answered or refused it without the tool", () => {
  expect(writes(call("zendesk/request"))).toBe(true);
  expect(writes(call("zendesk/request", { mode: "live" }))).toBe(true);
  expect(writes(call("kv/get", { driver: "host", readOnly: true }))).toBe(false);
  expect(writes(call("zendesk/request", { mode: "pinned" }))).toBe(false);
  expect(writes(call("zendesk/request", { mode: "mocked" }))).toBe(false);
  expect(writes(call("zendesk/request", { mode: "refused" }))).toBe(false);
  expect(writes(call("helpdesk/route-ticket", { driver: "typescript", task: true }))).toBe(false);
});

test("a write's note says it completed or did not, and other calls have none", () => {
  expect(writeNote(call("zendesk/request"))).toBe("This call wrote to zendesk, and it completed.");
  expect(writeNote(call("zendesk/request", { status: "failed" }))).toBe(
    "This call writes to zendesk. It did not complete.",
  );
  expect(writeNote(call("zendesk/request", { status: "unfinished" }))).toBe(
    "This call writes to zendesk. It did not complete.",
  );
  expect(writeNote(call("kv/get", { readOnly: true }))).toBeUndefined();
});

test("a failed run's banner names each tool that wrote once, joined in words", () => {
  const root = (children: Call[]) => [call("helpdesk/triage", { task: true, status: "failed", children })];
  const one = root([call("zendesk/request"), call("zendesk/request"), call("alerts/request", { status: "failed" })]);
  expect(writeBanner(one, "failed")).toBe(
    "This run failed after a write had completed. zendesk/request completed. The failure did not undo it.",
  );
  const three = root([call("zendesk/request"), call("kv/set", { children: [call("jira/create")] }), call("b/c")]);
  expect(writeBanner(three, "failed")).toBe(
    "This run failed after a write had completed. zendesk/request, kv/set, jira/create and b/c completed. " +
      "The failure did not undo it.",
  );
  expect(writeBanner(one, "succeeded")).toBeUndefined();
  expect(writeBanner(root([call("kv/get", { readOnly: true })]), "failed")).toBeUndefined();
});

test("the run page names a task by its last segment and a tool by its whole name", () => {
  expect(callName(call("helpdesk/triage/route-ticket", { task: true }))).toBe("route-ticket");
  expect(callName(call("zendesk/request"))).toBe("zendesk/request");
});

test("a value in brief shows two fields, a nested object as braces", () => {
  expect(brief({ a: 1, b: { c: 2 }, d: 3 })).toBe("a: 1, b: {…}, …");
  expect(brief({ a: "x" })).toBe('a: "x"');
  expect(brief([1, 2, 3])).toBe("[1, 2, …]");
  expect(outcomeLine(call("t", { output: { value: { ok: true } } }))).toBe("ok: true");
  expect(outcomeLine(call("t", { status: "failed", error: "timeout", errorText: "Took too long" }))).toBe(
    "Took too long",
  );
});

test("the line under a call stops at a fixed depth, however deep its output nests", () => {
  let rows: unknown = [];
  for (let depth = 0; depth < 20_000; depth++) {
    rows = [rows];
  }
  expect(outcomeLine(call("t", { output: { value: { rows } } }))).toBe("rows: [[…]]");
  expect(brief({ list: [{ a: 1 }, [2], []] })).toBe("list: [{…}, […], …]");
});

test("the line under a call marks what the capture policy hid, and says nothing only for no output", () => {
  const hidden = { value: { rows: [null, 2], count: 1 }, redactedPaths: [["rows", "0"]] };
  expect(outcomeLine(call("t", { output: hidden }))).toBe("rows: [redacted, 2], count: 1");
  expect(outcomeLine(call("t", { output: { value: [null], redactedPaths: [["0"]] } }))).toBe("[redacted]");
  expect(outcomeLine(call("t", { output: { redacted: true } }))).toBe("redacted");
  expect(outcomeLine(call("t", { output: { value: null } }))).toBe("null");
  expect(outcomeLine(call("t"))).toBe("");
});

test("the arrow keys, Home and End move through the tree and stop at its ends", () => {
  expect(["ArrowDown", "ArrowUp", "Home", "End", "a"].map(key => treeMove(5, 2, key))).toEqual([3, 1, 0, 4, undefined]);
  expect([treeMove(5, 4, "ArrowDown"), treeMove(5, 0, "ArrowUp")]).toEqual([4, 0]);
});

test("how a call failed names its error code, with its tool's error text when it reported one", () => {
  const failed = call("zendesk/request", { status: "failed", error: "tool", errorText: "Ticket 42 is locked" });
  expect(failureText(failed)).toBe("tool: Ticket 42 is locked");
  expect(failureText(call("zendesk/request", { status: "failed", error: "tool" }))).toBe("tool");
  expect(failureText(call("zendesk/request", { status: "cancelled", error: "cancelled" }))).toBe("cancelled");
  expect(failureText({ ...failed, status: "succeeded" })).toBeUndefined();
});
