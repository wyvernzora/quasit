import { expect, test } from "vitest";

import type { JsonObject } from "@quasit/protocol";

import { compile } from "../src/schema.js";

function validator(pattern: string) {
  return compile({
    type: "object",
    properties: { id: { type: "string", pattern } },
    required: ["id"],
    additionalProperties: false,
  });
}

test.each([
  ["^item-[0-9]+$", "item-001", ["item-", "item-1\n", "xitem-1", "item-1a"]],
  ["^[0-9a-f]{40}$", "a0".repeat(20), ["f".repeat(39), "f".repeat(41), "F".repeat(40)]],
  ["^A[0-9]{2}B[0-9]{4}$", "A01B1000", ["A1B1000", "A10B12345"]],
  ["^v[0-9]{1,3}\\.txt$", "v12.txt", ["v.txt", "v1234.txt", "v12-txt"]],
  ["^📦[a-z-]{2}$", "📦x-", ["📦a", "📦aa-"]],
  ["^[📦]$", "📦", ["\uD83D", "📦📦"]],
  ["^\\u{1F4E6}$", "📦", ["u"]],
  ["item", "an item here", ["ITEM", "record"]],
  ["^(?:item|order)-\\d+$", "order-12", ["other-12", "order-"]],
  ["^a{1,3}?$", "aaa", ["", "aaaa"]],
  ["^[a-z]+-[0-9]+$", "item-123", ["item-", "-123"]],
  ["^\\p{Letter}+$", "Ångström", ["123", ""]],
])("Ajv enforces the original pattern %s", (pattern, valid, invalid) => {
  const validate = validator(pattern);
  expect(validate({ id: valid })).toBe(true);
  for (const id of invalid) expect(validate({ id })).toBe(false);
});

test("long patterns and repeated suffixes use native matching", () => {
  const prefix = "a".repeat(300);
  const validate = validator("^" + prefix + "[0-9]+b{300}$");
  const id = prefix + "7".repeat(200_000) + "b".repeat(300);
  expect(validate({ id })).toBe(true);
  expect(validate({ id: id + "!" })).toBe(false);
});

test("patterns remain subject to the schema size and nesting limits", () => {
  expect(() => validator("a".repeat(32 * 1024))).toThrow("Expected a supported object-root JSON Schema");
  let nested: JsonObject = { type: "string", pattern: "item" };
  for (let depth = 0; depth < 12; depth++) nested = { type: "object", properties: { child: nested } };
  expect(() => compile(nested)).not.toThrow();
  const tooDeep = { type: "object", properties: { child: nested } };
  expect(() => compile(tooDeep)).toThrow("Expected a supported object-root JSON Schema");
});

test("pattern validation preserves strict object and string semantics", () => {
  const validate = validator("^[0-9]+$");
  const input = { id: 123 };
  const extra = { id: "123", extra: true };
  expect(validate(input)).toBe(false);
  expect(validate(extra)).toBe(false);
  expect(validate({})).toBe(false);
  expect(input).toEqual({ id: 123 });
  expect(extra).toEqual({ id: "123", extra: true });
});

test.each(["^[z-a]$", "^[a$", "^a{3,2}$", "(", "\\q"])("reports malformed Unicode pattern %s", pattern => {
  expect(() => validator(pattern)).toThrow("Invalid pattern at /properties/id/pattern");
});
