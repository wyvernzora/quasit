import { expect, it } from "vitest";

import { compileSchema, QuasitError } from "@quasit/core";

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
