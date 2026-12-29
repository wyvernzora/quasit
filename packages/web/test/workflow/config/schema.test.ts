import { expect, test } from "vitest";

import type { Tool } from "@quasit/api";

import type { ContractsAnswer } from "../../../src/tasks/may-call.js";
import { fieldsOf } from "../../../src/schema-form/fields.js";
import { inputFields, pollable, settingsFields, startable } from "../../../src/workflow/config/schema.js";

const task = (name: string, input: Tool["input"], output: Tool["output"] = {}): Tool => ({
  name,
  kind: "task",
  driver: "typescript",
  description: "",
  input,
  output,
});

const contracts: ContractsAnswer = {
  tools: [
    task(
      "claim",
      {
        type: "object",
        properties: { settings: { type: "object", properties: { queue: {} }, additionalProperties: false } },
      },
      {
        type: "object",
        properties: { items: { type: "array" } },
      },
    ),
    task("listish", {}, { type: "object", properties: { items: { type: "string" } } }),
    task("triage", {
      type: "object",
      properties: { items: { type: "array" }, mode: { type: "string" } },
      additionalProperties: false,
    }),
    task("plain", { type: "object", properties: { mode: { type: "string" } } }),
    { ...task("kv/get", { properties: { items: {} } }, { properties: { items: { type: "array" } } }), kind: "host" },
  ],
  unreachable: [],
  unusable: [],
};

test("a workflow starts a task whose input declares items, and polls one whose output declares an array of them", () => {
  expect(startable(contracts)).toEqual(["triage"]);
  expect(pollable(contracts)).toEqual(["claim"]);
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

test("a fixed input leaves out items, and is one JSON text for a task the contracts lack", () => {
  expect(inputFields(contracts, "triage", undefined)?.map(field => field.name)).toEqual(["mode"]);
  expect(inputFields(contracts, "gone", undefined)).toBeUndefined();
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

test("an object that allows properties it does not name, as one leaving additionalProperties out does, is JSON", () => {
  expect(fieldsOf({ type: "object" }, undefined)).toBeUndefined();
  expect(fieldsOf({ type: "object", properties: { mode: { type: "string" } } }, { mode: "a" })).toBeUndefined();
  const bare = { ...contracts, tools: [task("open", { type: "object", properties: { items: {} } })] };
  expect(inputFields(bare, "open", undefined)).toBeUndefined();
  expect(fieldsOf({ type: "object", additionalProperties: false }, undefined)).toEqual([]);
});

test("a poll's settings are what its source declares under settings", () => {
  expect(settingsFields(contracts, "claim", undefined)?.map(field => field.name)).toEqual(["queue"]);
  expect(settingsFields(contracts, "plain", undefined)).toEqual([]);
  expect(settingsFields(contracts, "plain", { queue: "a" })).toBeUndefined();
  expect(settingsFields(contracts, "gone", undefined)).toBeUndefined();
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
