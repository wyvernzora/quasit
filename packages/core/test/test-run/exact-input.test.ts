import { expect, it, vi } from "vitest";

import { codes, type JsonObject, type QuasitError, type TestPlan, type ToolBinding } from "@quasit/core";

import { attempt, chargesOf } from "../support/journal.js";
import { counted, type Handler, task } from "../support/test-run.js";

const pins = { filter: { zero: -0, one: 1 }, limit: 2 };
const input = { type: "object", properties: { query: {}, filter: {}, limit: {} }, additionalProperties: false };
const sent = { query: { b: [0, -0], a: null } };
const received = { ...sent, ...pins };

/** Evaluate a task below the root that makes one call of a tool, whose binding fixes nested values, under the plan. */
async function called(args: JsonObject, test: TestPlan) {
  const bindings: ToolBinding[] = [{ alias: "find", target: "store/find", with: pins }];
  const revisions = [task("root", [{ alias: "child", target: "child" }]), task("child", bindings)];
  const ended = vi.fn();
  const child: Handler = async ({ call }) => {
    ended(await call("find", args).catch((error: unknown) => (error as QuasitError).code));
    return {};
  };
  const tool = counted("store/find", input);
  const handlers = { root: ({ call }: Parameters<Handler>[0]) => call("child", {}), child };
  const { result, journal } = attempt({ revisions, handlers, tools: [tool] }, [], { test });
  await result;
  return {
    end: ended.mock.calls[0]?.[0] as unknown,
    charges: chargesOf(journal.records),
    executed: tool.execute.mock.calls,
  };
}

const pinned = { input: received, output: { pinned: -0 } };
const bytes = (value: JsonObject) => Buffer.byteLength(JSON.stringify(value));

it("a recorded call answers the very input that its target would receive in an evaluated run", async () => {
  const { end, charges, executed } = await called(sent, { answers: { "store/find": [{ output: {} }, pinned] } });
  // Vitest's equality tells -0 from 0.
  expect(end).toEqual(pinned.output);
  expect(charges).toEqual([{ path: "0/0/0", status: "succeeded", chargedBytes: bytes(pinned.output) }]);
  expect(executed).toEqual([]);
});

it.each<[string, JsonObject]>([
  ["the sign of a zero that the binding fixes", { ...sent, filter: { zero: 0, one: 1 }, limit: 2 }],
  ["the order of the fields that the binding fixes", { ...sent, filter: { one: 1, zero: -0 }, limit: 2 }],
  ["the order of the fixed fields and those that were sent", { ...pins, ...sent }],
  ["the sign of a zero that was sent", { query: { b: [-0, -0], a: null }, ...pins }],
  ["the order of the fields that were sent", { query: { a: null, b: [0, -0] }, ...pins }],
])("a recorded call that differs by %s answers nothing in an evaluated run", async (_, other) => {
  const recorded = { ...pinned, input: other };
  const mocked = await called(sent, { answers: { "store/find": [recorded, { output: { mocked: 1 } }] } });
  expect(mocked.end).toEqual({ mocked: 1 });
  const missed = await called(sent, { answers: { "store/find": [recorded] } });
  expect(missed.end).toBe(codes.tool);
  expect([mocked, missed].flatMap(({ executed }) => executed)).toEqual([]);
});
