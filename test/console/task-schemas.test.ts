import { expect, test } from "vitest";

import { compileSchema, type JsonObject, limitsFor } from "@quasit/core";

import { type Schema, servedSchema } from "../../packages/web/src/json/served-schema.js";
import { jsonService } from "../../packages/web/src/json/service.js";
import { schemaOf } from "../../packages/web/src/task/contract/schemas.js";

/** What the page marks in a value as the text of a field. */
const marks = (schema: Schema | undefined, value: unknown) =>
  jsonService(servedSchema(schema ?? {})).problems(JSON.stringify(value));

function isTaken(check: () => unknown) {
  try {
    check();
    return true;
  } catch {
    return false;
  }
}

/** One use of each keyword of draft-07, and one wrong use of some. */
const uses: readonly JsonObject[] = [
  ...[{ title: "A" }, { description: "a" }, { default: {} }, { examples: [] }, { $comment: "a" }, { $id: "a" }],
  ...[{ $ref: "#" }, { $schema: "http://json-schema.org/draft-07/schema#" }, { definitions: {} }, { format: "date" }],
  ...[{ properties: { a: { type: "string" } } }, { properties: { a: { type: "text" } } }, { patternProperties: {} }],
  ...[{ additionalProperties: false }, { additionalProperties: { type: "string" } }, { propertyNames: {} }],
  ...[
    { properties: { a: {} }, required: ["a"] },
    { required: "a" },
    { dependencies: {} },
    { minProperties: 1 },
    { maxProperties: 1 },
  ],
  ...[{ enum: [{}] }, { enum: [] }, { const: {} }, { type: "object" }],
  ...[{ allOf: [{}] }, { anyOf: [{}] }, { oneOf: [{}] }, { not: {} }, { if: {}, then: {}, else: {} }],
  ...[{ items: { type: "string" } }, { additionalItems: {} }, { contains: {} }, { uniqueItems: true }].map(
    inProperty("array"),
  ),
  ...[{ minItems: 1 }, { maxItems: 1 }, { minItems: -1 }].map(inProperty("array")),
  ...[{ minLength: 1 }, { maxLength: 1 }, { pattern: "^a$" }, { contentEncoding: "base64" }].map(inProperty("string")),
  ...[{ minimum: 1 }, { maximum: 1 }, { exclusiveMinimum: 1 }, { exclusiveMaximum: 1 }, { multipleOf: 2 }].map(
    inProperty("number"),
  ),
];

function inProperty(type: string) {
  return (use: JsonObject): JsonObject => ({ properties: { a: { type, ...use } } });
}

test("the page marks in the schema of a task just what the server does not take", async () => {
  const schema = schemaOf("inputSchemaText", "typescript");
  const texts = uses.map(use => ({ type: "object", ...use }));
  const unmarked = await Promise.all(texts.map(async text => ((await marks(schema, text)).length === 0 ? [text] : [])));
  const taken = texts.filter(text => isTaken(() => compileSchema(text)));
  expect(unmarked.flat()).toEqual(taken);
  expect(taken.length).toBeGreaterThan(20);
});

test("the page knows each limit of a task and what it can be", async () => {
  const schema = schemaOf("limitsText", "typescript");
  expect(await marks(schema, limitsFor())).toEqual([]);
  expect(Object.keys(schema?.properties ?? {}).toSorted()).toEqual(Object.keys(limitsFor()).toSorted());
  for (const maxTokens of [-1, 1.5, "1"]) {
    expect(isTaken(() => limitsFor({ maxTokens: maxTokens as number }))).toBe(false);
    expect(await marks(schema, { maxTokens })).toHaveLength(1);
  }
});
