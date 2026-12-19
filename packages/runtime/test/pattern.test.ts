import { expect, test } from "vitest";

import { compile } from "../src/schema.js";
import { supportsPattern } from "../src/pattern.js";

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
  ["^[a]+a{2}$", "aaa", ["aa", "aaab"]],
])("Ajv enforces the original pattern %s", (pattern, valid, invalid) => {
  const validate = validator(pattern);
  expect(validate({ id: valid })).toBe(true);
  for (const id of invalid) expect(validate({ id })).toBe(false);
});

test("a long run can match or fail with the maximum overlapping suffix", () => {
  const validate = validator("^item-[0-9]+[0-9]{32}$");
  const id = "item-" + "7".repeat(200_000);
  expect(validate({ id })).toBe(true);
  expect(validate({ id: id + "!" })).toBe(false);
});

test("only an unbounded run limits the expanded suffix to 32 positions", () => {
  expect(supportsPattern("^a+b{32}$")).toBe(true);
  expect(supportsPattern("^a+b{33}$")).toBe(false);
  expect(supportsPattern("^a+b{16}c{16}d$")).toBe(false);
  expect(supportsPattern("^a{223}b+c{32}$")).toBe(true);
  expect(supportsPattern("^a{1,2}b{254}$")).toBe(true);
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

test("source length and total expanded width have separate limits", () => {
  expect(supportsPattern("^" + "a".repeat(254) + "$")).toBe(true);
  expect(supportsPattern("^" + "a".repeat(255) + "$")).toBe(false);
  expect(supportsPattern("^a{128}b{128}$")).toBe(true);
  expect(supportsPattern("^a{128}b{129}$")).toBe(false);
  expect(supportsPattern("^a{0,257}$")).toBe(false);
  expect(supportsPattern("^a{9999999999999999}$")).toBe(false);
});

test.each([
  "abc",
  "^abc",
  "abc$",
  "\\^abc$",
  "^abc\\$",
  "^a^b$",
  "^a$b$",
  "^a|b$",
  "^[z-a]$",
  "^[a$",
  "^a{3,2}$",
  "^a{2,}$",
  "^.*$",
  "^a?$",
  "^a+?$",
  "^a{1,3}?$",
  "^(a+)+$",
  "^(?:ab){2}$",
  "^(?=a)a$",
  "^(a)\\1$",
  "^a+a+$",
  "^a{1,4}a{1,4}$",
  "^a+b{1,4}$",
  "^[^a]$",
  "^[\\w]$",
  "^\\d+$",
])("rejects unsupported or malformed pattern %s", pattern => {
  expect(() => validator(pattern)).toThrow("Unsupported pattern at /properties/id/pattern");
});
