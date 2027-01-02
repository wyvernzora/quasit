import { expect, test } from "vitest";

import { tokenRows, toolSignature } from "../../src/run/call-code.js";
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

test("a tool's signature has the shapes of what was recorded, and a dash only where nothing was", () => {
  const call: Call = {
    ...{ id: "c", name: "zendesk/request", driver: "http", task: false, status: "succeeded", startedAt: 0 },
    ...{ messages: [], retries: [], children: [] },
    ...{ input: { value: null }, output: { value: { id: 1, body: null } } },
  };
  expect(toolSignature(call).slice(1)).toEqual(["input:  null", "output: { id: number; body: null }"]);
  expect(toolSignature({ ...call, input: { value: { q: "x" } }, status: "failed" }).slice(1)).toEqual([
    "input:  { q: string }",
    "output: —",
  ]);
  const deep = { value: JSON.parse("[".repeat(5_000) + "]".repeat(5_000)) as unknown };
  expect(toolSignature({ ...call, input: deep })[1]).toBe("input:  …" + "[]".repeat(100));
  const unrecorded = { ...call };
  delete unrecorded.input;
  expect(toolSignature(unrecorded)[1]).toBe("input:  —");
});
