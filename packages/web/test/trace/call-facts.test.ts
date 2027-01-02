import { expect, test } from "vitest";

import { brief, failureText, outcomeLine } from "../../src/trace/call-facts.js";
import type { Call } from "../../src/trace/call-tree.js";

const call = (name: string, extra: Partial<Call> = {}): Call => ({
  ...{ id: name, name, driver: "http", task: false, status: "succeeded", startedAt: 0 },
  ...{ messages: [], retries: [], children: [] },
  ...extra,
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
  expect(brief([null], [["0"]])).toBe("[redacted]");
  expect(outcomeLine(call("t", { output: { redacted: true } }))).toBe("redacted");
  expect(brief(null)).toBe("null");
  expect(outcomeLine(call("t"))).toBe("");
});

test("how a call failed names its error code, with its tool's error text when it reported one", () => {
  const failed = call("zendesk/request", { status: "failed", error: "tool", errorText: "Ticket 42 is locked" });
  expect(failureText(failed)).toBe("tool: Ticket 42 is locked");
  expect(failureText(call("zendesk/request", { status: "failed", error: "tool" }))).toBe("tool");
  expect(failureText(call("zendesk/request", { status: "cancelled", error: "cancelled" }))).toBe("cancelled");
  expect(failureText({ ...failed, status: "succeeded" })).toBeUndefined();
});
