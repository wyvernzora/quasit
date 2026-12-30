import { expect, test } from "vitest";
import type { AssistantMessage, JsonObject, ToolCall } from "@earendil-works/pi-ai";

import { collectResponse } from "../../src/provider/collect.js";
import {
  collected,
  eventsOf,
  generous,
  nestedArguments,
  piMessage,
  pulled,
  start,
  terminal,
} from "../support/response.js";

const call: ToolCall = { type: "toolCall", id: "call-1", name: "lookup", arguments: { b: 1, a: [null, { c: "x" }] } };
const invalid = { reason: "invalid", message: "Model response is not valid" };

function withArguments(value: unknown, overrides: Partial<AssistantMessage> = {}) {
  return piMessage({ content: [{ ...call, arguments: value as JsonObject }], stopReason: "toolUse", ...overrides });
}

test("keeps signatures, redaction, namespace, effort, a false end of turn and the reported usage splits", async () => {
  const message = piMessage({
    content: [
      { type: "thinking", thinking: "[redacted]", thinkingSignature: "sealed", redacted: true },
      { type: "text", text: " spaced\n", textSignature: "text-signature" },
      { ...call, thoughtSignature: "thought-signature", namespace: "tools" },
    ],
    responseModel: "faux-1-dated",
    responseId: "response-1",
    providerThinkingLevel: "none",
    thinkingLevel: "off",
    endTurn: false,
    durationMs: 12,
    usage: {
      input: 0,
      output: 9,
      cacheRead: 0,
      cacheWrite: 4,
      cacheWrite1h: 0,
      reasoning: 6,
      imageOutput: 1,
      totalTokens: 13,
      cost: { input: 0, output: 1, cacheRead: 0, cacheWrite: 2, total: 5, totalFromProvider: false },
    },
  });
  const before = structuredClone(message);
  expect(await collected(message)).toStrictEqual(before);
});

test("leaves absent what the provider did not report, counts included", async () => {
  const message = piMessage({ content: [{ ...call, namespace: null as never }] });
  Reflect.set(message, "endTurn", undefined);
  Reflect.set(message, "responseId", null);
  Reflect.deleteProperty(message.usage, "cacheWrite");
  Reflect.deleteProperty(message.usage.cost, "cacheRead");
  await expect(collected(message)).resolves.toStrictEqual({
    role: "assistant",
    api: "faux-api",
    provider: "faux",
    model: "faux-1",
    timestamp: 1000,
    durationMs: 0,
    stopReason: "stop",
    content: [call],
    usage: {
      input: 7,
      output: 5,
      cacheRead: 3,
      totalTokens: 17,
      cost: { input: 0.7, output: 0.5, cacheWrite: 0.2, total: 1.7 },
    },
  });
});

test("keeps nothing it does not name, at any level", async () => {
  const extra = { headers: { authorization: "Bearer fake-sentinel" }, partialArgs: "sentinel" };
  const base = piMessage({ stopReason: "error" });
  const usage = { ...base.usage, ...extra, cost: { ...base.usage.cost, ...extra } };
  const content = [{ type: "text" as const, text: "a" }, { type: "thinking" as const, thinking: "b" }, call];
  const message = {
    ...base,
    ...extra,
    content: content.map(block => ({ ...block, ...extra })),
    usage,
    errorMessage: "sentinel error text",
    rawStopReason: "sentinel",
    deferred: { provider: "faux", modelId: "faux-1", api: "faux-api", id: "sentinel" },
    diagnostics: [{ type: "sentinel", timestamp: 1, error: { message: "sentinel" } }],
  };
  const response = await collected(message);
  expect(JSON.stringify(response)).not.toContain("sentinel");
  expect(response).toStrictEqual({ ...base, content, durationMs: 0 });
});

test("keeps the order of argument members and one named __proto__", async () => {
  const text = '{"z":1,"__proto__":{"y":2},"a":{"d":3,"c":4}}';
  const response = await collected(withArguments(JSON.parse(text)));
  expect(JSON.stringify((response.content[0] as ToolCall).arguments)).toBe(text);
});

test.each([[{}], [null], [["text"]]])("keeps the exact error of malformed arguments given as %j", async value => {
  const argumentsError = 'Unexpected end\n\nReceived arguments:\n{"count":';
  const message = piMessage({ content: [{ ...call, arguments: value as JsonObject, argumentsError }] });
  await expect(collected(message)).resolves.toHaveProperty("content", [{ ...call, arguments: {}, argumentsError }]);
});

test("gives the value that its JSON text gives, also for a negative zero", async () => {
  const message = withArguments({ offset: -0 });
  const response = await collectResponse(eventsOf(start(), terminal(message)), generous);
  expect(response).toStrictEqual(JSON.parse(JSON.stringify(response)));
});

test.each([
  ["aborted", ["partial"]],
  ["error", "partial"],
  ["aborted", null],
  ["error", undefined],
] as const)("marks a call of a response that ended as %s with arguments %j as malformed", async (stopReason, value) => {
  await expect(collected(withArguments(value, { stopReason }))).resolves.toHaveProperty("content", [
    { ...call, arguments: {}, argumentsError: "The response ended before the arguments were complete" },
  ]);
});

test("records arguments without a prototype", async () => {
  const value: unknown = Object.assign(Object.create(null), { a: 1 });
  await expect(collected(withArguments(value))).resolves.toHaveProperty("content", [{ ...call, arguments: { a: 1 } }]);
});

test("refuses arguments nested deeper than 256 levels as over the limit", async () => {
  const deepest = nestedArguments(256);
  await expect(collected(withArguments(deepest))).resolves.toHaveProperty("content", [{ ...call, arguments: deepest }]);
  const source = pulled([start(), terminal(withArguments(nestedArguments(257)))]);
  await expect(collectResponse(source.events, generous)).rejects.toMatchObject({ reason: "limit" });
  expect(source.next).toHaveBeenCalledTimes(2);
});

test("refuses finished arguments that are not an object when their error is empty", async () => {
  const message = piMessage({ content: [{ ...call, arguments: [] as never, argumentsError: "" }] });
  await expect(collected(message)).rejects.toMatchObject(invalid);
});

test.each<[string, unknown]>([
  ["an array", []],
  ["text", "{}"],
  ["null", null],
  ["an instance", new Date(0)],
  ["a nested undefined", { a: undefined }],
  ["a nested NaN", { a: [NaN] }],
  ["a nested infinity", { a: { b: -Infinity } }],
  ["a nested instance", { a: new Map() }],
  ["a hole", { a: new Array(1) }],
  ["a bigint", { a: 1n }],
])("refuses finished arguments that are %s", async (_name, value) => {
  await expect(collected(withArguments(value))).rejects.toMatchObject(invalid);
});

test.each<[string, (message: AssistantMessage) => void]>([
  ["a cost that is not finite", message => (message.usage.cost.total = Infinity)],
  ["a count that is not finite", message => (message.usage.reasoning = NaN)],
  ["a timestamp that is not finite", message => (message.timestamp = NaN)],
  ["no model", message => Reflect.deleteProperty(message, "model")],
  ["a model that is null", message => Reflect.set(message, "model", null)],
  ["another role", message => Reflect.set(message, "role", "user")],
  ["content that is an object", message => Reflect.set(message, "content", {})],
  ["content that is a number", message => Reflect.set(message, "content", 1)],
  ["content that is an empty map", message => Reflect.set(message, "content", new Map())],
  ["no usage", message => Reflect.deleteProperty(message, "usage")],
  ["a block of another type", message => Reflect.set(message.content, 0, { type: "image", data: "", mimeType: "" })],
  ["a signature that is not text", message => Reflect.set(message.content[0] ?? {}, "textSignature", { v: 1 })],
])("refuses a response with %s", async (_name, change) => {
  const message = piMessage();
  change(message);
  await expect(collected(message)).rejects.toMatchObject(invalid);
});
