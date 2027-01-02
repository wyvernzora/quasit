import { expect, it } from "vitest";

import { compileForeignSchema, compileSchema, type JsonObject } from "@quasit/core";

import { mismatchOf } from "../../../../src/saved/check/content/mismatch.js";

const text = { type: "string" };
const closed = (properties: JsonObject, required = Object.keys(properties)) => ({
  ...{ type: "object", properties, required },
  additionalProperties: false,
});

it.each<[string, JsonObject, JsonObject, object | undefined]>([
  ["fits", closed({ to: text }), { to: "a" }, undefined],
  ["lacks a member", closed({ "a/b~": text }), {}, { pointer: "/a~1b~0", message: "is missing" }],
  ["has one too many", closed({}), { more: "secret" }, { pointer: "/more", message: "is not in the schema" }],
  [
    "has a name that is not allowed",
    { type: "object", propertyNames: { maxLength: 3 } },
    { "a/bc": "secret" },
    { pointer: "/a~1bc", message: "has a name that the schema does not allow" },
  ],
  [
    "has another type further in",
    closed({ items: { type: "array", items: closed({ n: { type: "integer" } }) } }),
    { items: [{ n: 1 }, { n: "secret" }] },
    { pointer: "/items/1/n", message: "must be integer" },
  ],
  ["breaks a rule of the whole", { type: "object", minProperties: 1 }, {}, { pointer: "" }],
])("a value that %s is told by where it breaks the schema", (_how, schema, value, expected) => {
  const found = mismatchOf(compileForeignSchema(schema), value);
  expect(found).toEqual(expected && (expect.objectContaining(expected) as unknown));
  expect(JSON.stringify([found])).not.toContain("secret");
});

it("a value that fits none of several schemas is not told that it breaks one of them", () => {
  const schema = closed({ to: { anyOf: [text, closed({ name: text })] } });
  const found = mismatchOf(compileForeignSchema(schema), { to: {} });
  expect(found).toEqual({ pointer: "/to", message: "must match a schema in anyOf" });
});

it("a name without an end is left out, as half a pointer leads nowhere", () => {
  const found = mismatchOf(compileSchema(closed({})), { ["x".repeat(5000)]: 1 });
  expect(found).toEqual({ pointer: "", message: "does not fit the schema" });
});
