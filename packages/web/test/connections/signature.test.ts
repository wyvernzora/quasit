import { expect, test } from "vitest";

import { signature } from "../../src/connections/signature.js";

test("an object's properties are listed in order, `?` marking those not required", () => {
  expect(
    signature({
      type: "object",
      properties: { query: { type: "string" }, limit: { type: "integer" } },
      required: ["query"],
    }),
  ).toBe("{ query: string; limit?: integer }");
});

test("a nested object is spelled out, and an array is its items' form followed by []", () => {
  const ticket = { type: "object", properties: { id: { type: "number" } }, required: ["id"] };
  expect(
    signature({
      type: "object",
      properties: { tickets: { type: "array", items: ticket }, tags: { type: "array", items: { type: "string" } } },
      required: ["tickets", "tags"],
    }),
  ).toBe("{ tickets: { id: number }[]; tags: string[] }");
});

test("an object without properties is {}, a schema without a type {…}, and several types are joined", () => {
  expect(signature({ type: "object", properties: {} })).toBe("{}");
  expect(signature({ type: "object" })).toBe("object");
  expect(signature({})).toBe("{…}");
  expect(signature(true)).toBe("{…}");
  expect(signature({ type: ["string", "null"] })).toBe("string | null");
  expect(signature({ type: "array" })).toBe("array");
});

test("objects deeper than three levels read {…}", () => {
  const nest = (inner: object) => ({ type: "object", properties: { a: inner }, required: ["a"] });
  expect(signature(nest(nest(nest({ type: "string" }))))).toBe("{ a: { a: { a: string } } }");
  expect(signature(nest(nest(nest(nest({ type: "string" })))))).toBe("{ a: { a: { a: {…} } } }");
});

test("a property named __proto__ is listed like any other", () => {
  const schema: unknown = JSON.parse(
    '{"type":"object","properties":{"__proto__":{"type":"string"},"constructor":{"type":"number"}},"required":["__proto__"]}',
  );
  expect(signature(schema)).toBe("{ __proto__: string; constructor?: number }");
});

test("arrays count toward the depth as objects do", () => {
  const list = (items: object) => ({ type: "array", items });
  expect(signature(list(list(list({ type: "string" }))))).toBe("string[][][]");
  expect(signature(list(list(list(list({ type: "string" })))))).toBe("…[][][][]");
  const wrap = {
    type: "object",
    properties: { a: list(list({ type: "object", properties: { b: { type: "string" } } })) },
  };
  expect(signature(wrap)).toBe("{ a?: {…}[][] }");
});

test("at most eight properties of an object are drawn, then …", () => {
  const properties = Object.fromEntries("abcdefghij".split("").map(name => [name, { type: "string" }]));
  expect(signature({ type: "object", properties, required: [] })).toBe(
    "{ a?: string; b?: string; c?: string; d?: string; e?: string; f?: string; g?: string; h?: string; … }",
  );
});

test("the whole line is cut at 160 characters with …", () => {
  const long = (name: string): [string, object] => [name.repeat(20), { type: "string" }];
  const properties = Object.fromEntries(["a", "b", "c", "d", "e", "f", "g", "h"].map(long));
  const line = signature({ type: "object", properties });
  expect(line).toHaveLength(160);
  expect(line.endsWith("…")).toBe(true);
  expect(line.startsWith("{ " + "a".repeat(20) + "?: string; ")).toBe(true);
  expect(signature({ type: "string" })).toBe("string");
});

test("20,000 nested arrays return a signature rather than throw", () => {
  let schema: object = { type: "string" };
  for (let level = 0; level < 20_000; level++) {
    schema = { type: "array", items: schema };
  }
  expect(signature(schema)).toBe("…[][][][]");
});
