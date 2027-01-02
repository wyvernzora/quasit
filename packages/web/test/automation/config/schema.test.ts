import { expect, test } from "vitest";

import type { SavedTask } from "@quasit/api/internal";

import { fieldsOf } from "../../../src/schema-form/fields.js";
import {
  inputFields,
  inputSchema,
  isPollable,
  isStartable,
  settingsFields,
  settingsSchema,
} from "../../../src/automation/config/schema.js";

const task = (input: object, output: object = {}) =>
  ({ inputSchemaText: JSON.stringify(input), outputSchemaText: JSON.stringify(output) }) as SavedTask;
const items = { type: "object", properties: { items: { type: "array" } } };
const triage = task({ ...items, properties: { ...items.properties, mode: {} }, additionalProperties: false });
const queue = { type: "object", properties: { queue: {} }, additionalProperties: false };
const claim = task({ type: "object", properties: { settings: queue } }, items);

test("an automation starts a task whose input declares items, and polls one whose output declares an array of them", () => {
  const listish = task({}, { type: "object", properties: { items: { type: "string" } } });
  expect([triage, claim].map(isStartable)).toEqual([true, false]);
  expect([claim, listish, triage].map(isPollable)).toEqual([true, false, false]);
  expect(settingsFields(claim, undefined)?.map(({ name }) => name)).toEqual(["queue"]);
});

test("the schema of a fixed input is its task's but for items, and that of settings is what the source declares", () => {
  const required = ["items", "mode"];
  const strict = task({ ...items, properties: { ...items.properties, mode: {} }, required });
  expect(inputSchema(strict)).toEqual({ type: "object", properties: { mode: {} }, required: ["mode"] });
  expect(settingsSchema(claim)).toEqual(queue);
  expect([settingsSchema(triage), settingsSchema(undefined), inputSchema(undefined)]).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});

test("a field is drawn only when its control gives back every value its schema allows, else it is JSON", () => {
  const schema = {
    type: "object",
    properties: {
      format: { type: "string", enum: ["short", "long"] },
      level: { enum: [1, "1", null] },
      limit: { type: "integer" },
      ratio: { type: "number", description: "How much" },
      dryRun: { type: "boolean" },
      channel: { type: "string" },
      filters: { type: "object" },
      tags: { type: "array" },
      anything: {},
      either: { type: ["integer", "null"] },
      fixed: { const: 2 },
      shaped: { type: "string", oneOf: [{ minLength: 1 }] },
      nested: { enum: [[1], 2] },
    },
    required: ["format", "channel"],
    additionalProperties: false,
  };
  const fields = fieldsOf(schema, undefined) ?? [];
  expect(fields.map(({ name, kind, optional, help }) => [name, kind, optional, help])).toEqual([
    ["format", "enum", false, "One of short, long"],
    ["level", "enum", true, "One of 1, 1, null"],
    ["limit", "number", true, "integer"],
    ["ratio", "number", true, "How much"],
    ["dryRun", "boolean", true, "boolean"],
    ["channel", "text", false, "string"],
    ["filters", "raw", true, "object, as JSON"],
    ["tags", "raw", true, "array, as JSON"],
    ["anything", "raw", true, "Any value, as JSON"],
    ["either", "raw", true, "integer or null, as JSON"],
    ["fixed", "raw", true, "Always 2, as JSON"],
    ["shaped", "raw", true, "string, as JSON"],
    ["nested", "raw", true, "Any value, as JSON"],
  ]);
  expect(fields[1]?.options).toEqual([1, "1", null]);
});

test("a fixed input leaves out items, and is one JSON text for a task that is not published", () => {
  expect(inputFields(triage, undefined)?.map(field => field.name)).toEqual(["mode"]);
  expect(inputFields(undefined, undefined)).toBeUndefined();
});

test("an object is one JSON text when its schema cannot be drawn or it holds a property no field shows", () => {
  const mode = { mode: { type: "string" } };
  expect(fieldsOf({ type: "object", properties: mode, oneOf: [] }, undefined)).toBeUndefined();
  expect(fieldsOf({ type: "array" }, undefined)).toBeUndefined();
  expect(fieldsOf({ type: "object", properties: mode, additionalProperties: true }, undefined)).toBeUndefined();
  expect(fieldsOf({ type: "object", properties: mode, additionalProperties: {} }, undefined)).toBeUndefined();
  expect(fieldsOf({ type: "object", properties: mode, additionalProperties: false }, undefined)).toHaveLength(1);
  const closed = { type: "object", properties: mode, additionalProperties: false };
  expect(fieldsOf(closed, { mode: "a" })).toHaveLength(1);
  expect(fieldsOf(closed, { mode: "a", other: 1 })).toBeUndefined();
  expect(fieldsOf(closed, { items: [] }, ["items"])).toBeUndefined();
});

test("each keyword the server's check of a fixed input does not take makes the object one JSON text", () => {
  const keywords = ["$ref", "const", "enum", "allOf", "anyOf", "oneOf", "not", "if", "then", "else", "dependencies"];
  const more = ["dependentRequired", "dependentSchemas", "patternProperties", "propertyNames", "minProperties"];
  for (const keyword of [...keywords, ...more, "maxProperties"]) {
    expect(
      fieldsOf({ type: "object", properties: { mode: {} }, additionalProperties: false, [keyword]: 1 }, undefined),
      keyword,
    ).toBeUndefined();
  }
});
