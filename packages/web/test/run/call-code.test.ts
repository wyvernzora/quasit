import { expect, test } from "vitest";

import { tokenRows, tokensTitle, toolSignature } from "../../src/run/call-code.js";
import type { Call } from "../../src/trace/call-tree.js";

test("tokens read as new input, cached input read and written, reasoning, the answer without it and the total", () => {
  const usage = { input: 1200, output: 340, reasoning: 90, cacheRead: 2000, cacheWrite: 48, totalTokens: 3588 };
  expect(tokenRows({ ...usage, complete: true })).toEqual([
    ["New input", "1,200"],
    ["Cached input", "2,048"],
    ["Reasoning", "90"],
    ["Answer", "250"],
    ["Total", "3,588"],
  ]);
  expect(tokenRows({ input: 10, output: 5, complete: false }).map(row => row[1])).toEqual(["10", "—", "—", "5", "—"]);
});

test("a tool's signature says what it is, whether it reads or writes, and the shapes it recorded", () => {
  const call: Call = {
    ...{ id: "c", name: "zendesk/request", driver: "http", task: false, status: "succeeded", startedAt: 0 },
    ...{
      messages: [],
      retries: [],
      children: [],
      input: { value: { path: "/t", n: 1 } },
      output: { value: { body: null } },
    },
  };
  expect(toolSignature(call)).toEqual([
    "// HTTP tool of zendesk, writes",
    "input:  { path: string; n: number }",
    "output: { body: null }",
  ]);
  expect(toolSignature({ ...call, driver: "host", readOnly: true, status: "failed" })).toEqual([
    "// Built-in tool, reads",
    "input:  { path: string; n: number }",
    "output: —",
  ]);
});

test("a tool's signature names what the capture policy hid, and a dash only where nothing was recorded", () => {
  const call: Call = {
    ...{ id: "c", name: "zendesk/request", driver: "http", task: false, status: "succeeded", startedAt: 0 },
    ...{ messages: [], retries: [], children: [] },
    ...{ input: { redacted: true }, output: { value: { id: 1, body: null }, redactedPaths: [["body"]] } },
  };
  expect(toolSignature(call).slice(1)).toEqual(["input:  redacted", "output: { id: number; body: redacted }"]);
  expect(toolSignature({ ...call, input: { value: { q: "x" } }, status: "failed" }).slice(1)).toEqual([
    "input:  { q: string }",
    "output: —",
  ]);
  const unrecorded = { ...call };
  delete unrecorded.input;
  expect(toolSignature(unrecorded)[1]).toBe("input:  —");
});

test("a tool's signature gives an array's member types and names a member hidden inside it", () => {
  const call: Call = {
    ...{ id: "c", name: "kv/list", driver: "host", task: false, status: "succeeded", startedAt: 0 },
    ...{ messages: [], retries: [], children: [], input: { value: { keys: [] } } },
    ...{ output: { value: { rows: [null, 2], tags: ["a", "b"] }, redactedPaths: [["rows", "0"]] } },
  };
  expect(toolSignature(call).slice(1)).toEqual([
    "input:  { keys: [] }",
    "output: { rows: (redacted | number)[]; tags: string[] }",
  ]);
});

test("a tool's signature stops at the fixed depth of a value nested thousands deep", () => {
  let value: Record<string, unknown> = { leaf: true };
  for (let depth = 0; depth < 20_000; depth++) {
    value = { next: value };
  }
  const call: Call = {
    ...{ id: "c", name: "zendesk/request", driver: "http", task: false, status: "succeeded", startedAt: 0 },
    ...{ messages: [], retries: [], children: [], input: { value: {} }, output: { value } },
  };
  const output = toolSignature(call)[2] ?? "";
  expect(output.match(/next/g)).toHaveLength(100);
  expect(output).toContain("next: … }");
});

test("the tokens' heading says when the call reported only part of its usage", () => {
  expect(tokensTitle({ input: 10, output: 5, complete: true })).toBe("Tokens");
  expect(tokensTitle({ input: 10, complete: false })).toBe("Tokens (incomplete)");
});
