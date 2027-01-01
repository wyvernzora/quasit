import { expect, test } from "vitest";
import type { AssistantMessage, JsonObject, ToolCall } from "@earendil-works/pi-ai";

import { collectResponse } from "../../src/provider/collect.js";
import { collected, generous, nestedArguments, piMessage, pulled, start, terminal } from "../support/response.js";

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

test("keeps the exact error of malformed arguments given as null", async () => {
  const argumentsError = 'Unexpected end\n\nReceived arguments:\n{"count":';
  const message = piMessage({ content: [{ ...call, arguments: null as never, argumentsError }] });
  await expect(collected(message)).resolves.toHaveProperty("content", [{ ...call, arguments: {}, argumentsError }]);
});

test("marks a call of a response that ended as an error as malformed", async () => {
  await expect(collected(withArguments("partial", { stopReason: "error" }))).resolves.toHaveProperty("content", [
    { ...call, arguments: {}, argumentsError: "The response ended before the arguments were complete" },
  ]);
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
  ["a nested NaN", { a: [NaN] }],
  ["a nested instance", { a: new Map() }],
])("refuses finished arguments that are %s", async (_name, value) => {
  await expect(collected(withArguments(value))).rejects.toMatchObject(invalid);
});

test.each<[string, (message: AssistantMessage) => void]>([
  ["a count that is not finite", message => (message.usage.reasoning = NaN)],
  ["no model", message => Reflect.deleteProperty(message, "model")],
  ["content that is an object", message => Reflect.set(message, "content", {})],
  ["a block of another type", message => Reflect.set(message.content, 0, { type: "image", data: "", mimeType: "" })],
])("refuses a response with %s", async (_name, change) => {
  const message = piMessage();
  change(message);
  await expect(collected(message)).rejects.toMatchObject(invalid);
});
