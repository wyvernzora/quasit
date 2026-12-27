import { expect, test } from "vitest";

import type { ContractsAnswer } from "../src/may-call.js";
import { fieldsOf, inputFields, pollable, settingsFields, startable } from "../src/workflow-schema.js";

const task = (name: string, input: unknown, output: unknown = {}) => ({
  name,
  kind: "task",
  description: "",
  input,
  output,
});

const contracts: ContractsAnswer = {
  tools: [
    task(
      "claim",
      { type: "object", properties: { settings: { type: "object", properties: { queue: {} } } } },
      {
        type: "object",
        properties: { items: { type: "array" } },
      },
    ),
    task("listish", {}, { type: "object", properties: { items: { type: "string" } } }),
    task("triage", { type: "object", properties: { items: { type: "array" }, mode: { type: "string" } } }),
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

test("a field is a select of its enum, a number, a checkbox, JSON for an object or array, or text", () => {
  const schema = {
    type: "object",
    properties: {
      format: { type: "string", enum: ["short", "long"] },
      limit: { type: "integer" },
      ratio: { type: "number", description: "How much" },
      dryRun: { type: "boolean" },
      filters: { type: "object" },
      tags: { type: "array" },
      channel: { type: "string" },
      anything: {},
    },
    required: ["format", "channel"],
  };
  expect(fieldsOf(schema).map(({ name, kind, optional, help }) => [name, kind, optional, help])).toEqual([
    ["format", "enum", false, "One of short, long"],
    ["limit", "number", true, "integer"],
    ["ratio", "number", true, "How much"],
    ["dryRun", "boolean", true, "boolean"],
    ["filters", "json", true, "object"],
    ["tags", "json", true, "array"],
    ["channel", "text", false, "string"],
    ["anything", "text", true, "Any value"],
  ]);
  expect(fieldsOf(schema)[0]?.options).toEqual(["short", "long"]);
});

test("a fixed input leaves out items, and a schema with a keyword the server's check does not take has no fields", () => {
  expect(inputFields(contracts, "triage")?.map(field => field.name)).toEqual(["mode"]);
  expect(inputFields(contracts, "gone")).toBeUndefined();
  expect(fieldsOf({ type: "object", properties: { mode: {} }, minProperties: 1 })).toEqual([]);
  expect(fieldsOf({ type: "object", properties: { mode: {} }, oneOf: [] })).toEqual([]);
  expect(fieldsOf({ type: "object", properties: { mode: {} }, additionalProperties: false })).toHaveLength(1);
});

test("a poll's settings are what its source declares under settings", () => {
  expect(settingsFields(contracts, "claim")?.map(field => field.name)).toEqual(["queue"]);
  expect(settingsFields(contracts, "plain")).toEqual([]);
  expect(settingsFields(contracts, "gone")).toBeUndefined();
});

test("each keyword the server's check of a fixed input does not take leaves a schema without fields", () => {
  const keywords = ["$ref", "const", "enum", "allOf", "anyOf", "oneOf", "not", "if", "then", "else", "dependencies"];
  const more = ["dependentRequired", "dependentSchemas", "patternProperties", "propertyNames", "minProperties"];
  for (const keyword of [...keywords, ...more, "maxProperties"])
    expect(fieldsOf({ type: "object", properties: { mode: {} }, [keyword]: 1 }), keyword).toEqual([]);
});
