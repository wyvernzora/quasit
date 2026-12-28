import { expect, it } from "vitest";

import { compileSchema, QuasitError, type JsonObject } from "@quasit/core";

const schema = {
  type: "object",
  properties: { count: { type: "integer" } },
  required: ["count"],
  additionalProperties: false,
};

it("validates without coercing, filling or dropping fields", () => {
  const validate = compileSchema(schema);
  expect(validate({ count: 1 })).toBe(true);
  for (const input of [{}, { count: "1" }, { count: 1, extra: true }, null, []]) {
    const copy = structuredClone(input);
    expect(validate(input)).toBe(false);
    expect(input).toEqual(copy);
  }
  expect(validate(Object.create({ count: 1 }))).toBe(false);
});

it("rejects schema defaults and unsupported roots", () => {
  expect(() => compileSchema({ ...schema, properties: { count: { type: "integer", default: 1 } } })).toThrow(
    QuasitError,
  );
  expect(() => compileSchema({ type: "string" })).toThrow(QuasitError);
});

// Ajv matches patterns unanchored and in Unicode mode.
it.each([
  ["^[📦]$", "📦", "\uD83D"],
  ["^\\u{1F4E6}$", "📦", "u"],
  ["^\\p{Letter}+$", "Ångström", "123"],
  ["item", "an item here", "ITEM"],
])("enforces pattern %s", (pattern, valid, invalid) => {
  const validate = compileSchema({ type: "object", properties: { id: { type: "string", pattern } } });
  expect(validate({ id: valid })).toBe(true);
  expect(validate({ id: invalid })).toBe(false);
});

it.each(["^[z-a]$", "\\q"])("reports malformed Unicode pattern %s", pattern => {
  expect(() => compileSchema({ type: "object", properties: { id: { type: "string", pattern } } })).toThrow(
    "Invalid pattern at /properties/id/pattern",
  );
});

it("applies the size and nesting limits to schemas", () => {
  expect(() => compileSchema({ type: "object", description: "a".repeat(32 * 1024) })).toThrow(
    "Expected a supported object-root JSON Schema",
  );
  let nested: JsonObject = { type: "string" };
  for (let depth = 0; depth < 12; depth++) {
    nested = { type: "object", properties: { child: nested } };
  }
  expect(() => compileSchema(nested)).not.toThrow();
  expect(() => compileSchema({ type: "object", properties: { child: nested } })).toThrow(
    "Expected a supported object-root JSON Schema",
  );
});
