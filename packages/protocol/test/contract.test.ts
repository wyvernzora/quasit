import { expect, expectTypeOf, test } from "vitest";

import {
  MAX_FRAME,
  SUBMIT,
  VERSION,
  limitsSchema,
  notification,
  requests,
  responses,
  type JsonObject,
  type Params,
  type Reply,
  type ToolDescriptor,
} from "@quasit/protocol";

const config = { worker: "general", model: "faux/model" };
const turn = { sessionId: "s", turnId: "t" };

test("session defaults are fresh for every parse and leave the input untouched", () => {
  const input = Object.freeze(config);
  const schema = requests["session/new"];
  const session = schema.parse(input);
  expectTypeOf(session).toEqualTypeOf<Params<"session/new">>();
  expectTypeOf(session.tools).toEqualTypeOf<ToolDescriptor[]>();
  expect(session.tools).toEqual([]);
  expect(session.tools).not.toBe(schema.parse(input).tools);
  expect(input).not.toHaveProperty("tools");
});

test("session options reject extra fields, invalid tools and coercion", () => {
  const tool = { name: "lookup", description: "Find", inputSchema: { type: "object" } };
  const schema = requests["session/new"];
  expect(schema.parse({ ...config, tools: [tool] }).tools).toEqual([tool]);
  for (const invalid of [
    { extra: true },
    { worker: "" },
    { tools: null },
    { tools: Array.from({ length: 65 }, () => tool) },
    { tools: [{ ...tool, name: SUBMIT }] },
    { tools: [{ ...tool, name: "a.b" }] },
    { tools: [{ ...tool, inputSchema: [] }] },
    { reasoningEffort: "unknown" },
    { timeoutMs: "400" },
    { maxCorrections: -1 },
    { maxTurns: 1.5 },
  ]) {
    expect(schema.safeParse({ ...config, ...invalid }).success).toBe(false);
  }
});

test("worker and session limits share the same bounds", () => {
  const limits = { timeoutMs: 1, maxToolCalls: 1, maxTurns: 1, maxCorrections: 0, maxOutputBytes: MAX_FRAME / 2 };
  expect(limitsSchema.parse(limits)).toEqual(limits);
  expect(requests["session/new"].parse({ ...config, ...limits })).toMatchObject(limits);
  for (const invalid of [{ maxOutputBytes: MAX_FRAME / 2 + 1 }, { maxToolCalls: 0 }, { timeoutMs: 2147483648 }]) {
    expect(limitsSchema.safeParse({ ...limits, ...invalid }).success).toBe(false);
    expect(requests["session/new"].safeParse({ ...config, ...limits, ...invalid }).success).toBe(false);
  }
});

test("version negotiation accepts an integer request and requires a v1 response", () => {
  const version = VERSION + 1;
  expect(requests.initialize.safeParse({ version, token: "test" }).success).toBe(true);
  expect(responses.initialize.safeParse({ version, capabilities: [] }).success).toBe(false);
  expectTypeOf<Reply<"initialize">["version"]>().toEqualTypeOf<1>();
});

test("progress and final results remain distinct discriminated unions", () => {
  const event = { type: "text", delta: "partial" };
  const result = { type: "structured", output: { rows: [null, 1, true, { label: "item" }] } };
  const schema = responses["session/prompt"];
  expect(notification.parse({ ...turn, event }).event).toEqual(event);
  expect(notification.safeParse({ ...turn, event: result }).success).toBe(false);
  expect(schema.safeParse(event).success).toBe(false);
  expect(schema.safeParse({ ...result, text: "extra" }).success).toBe(false);
  expect(schema.safeParse({ ...result, output: [] }).success).toBe(false);
  const parsed = schema.parse(result);
  expect(parsed).toEqual(result);
  expectTypeOf(parsed).toEqualTypeOf<Reply<"session/prompt">>();
  if (parsed.type === "structured") expectTypeOf(parsed.output).toEqualTypeOf<JsonObject>();
  else expectTypeOf(parsed.text).toEqualTypeOf<string>();
});

test("usage is optional, strictly numeric and confined to the result envelope", () => {
  const schema = responses["session/prompt"];
  const answer = { type: "text", text: "done" };
  const partial = { complete: false, output: 0 };
  expect(schema.parse({ ...answer, usage: partial }).usage).toEqual(partial);
  for (const usage of [
    { complete: false },
    { ...partial, complete: true },
    { ...partial, input: -1 },
    { ...partial, cacheRead: 1.5 },
    { ...partial, reasoning: "4" },
    { ...partial, totalTokens: Number.MAX_SAFE_INTEGER + 1 },
    { ...partial, cost: 1 },
  ]) {
    expect(schema.safeParse({ ...answer, usage }).success).toBe(false);
  }
});
