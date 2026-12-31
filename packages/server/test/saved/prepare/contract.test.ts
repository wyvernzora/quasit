import { expect, it, onTestFinished, vi } from "vitest";

import type { TaskLimits } from "@quasit/core";

import { preparationLimits } from "../../../src/saved/prepare/limits.js";
import { decodeProduct } from "../../../src/saved/prepare/product.js";
import { prepareTask } from "../../../src/saved/prepare/task.js";
import { taskFormats } from "../../../src/server/drivers.js";
import { plainContract } from "../../support/saved/contract.js";
import { stored, type StoredFields } from "../../support/saved/stored-task.js";

const prepare = (fields: StoredFields) => prepareTask(stored(fields), taskFormats, preparationLimits);

function productOf(fields: StoredFields) {
  const outcome = prepare(fields);
  if (outcome.state !== "prepared") {
    throw new Error("Not prepared: " + JSON.stringify(outcome));
  }
  const { driver, abi } = stored(fields);
  return decodeProduct(outcome.bytes, { driver, abi, digest: outcome.digest });
}

const prompt = { driver: "inference", source: "Read", options: '{"model":"a/b"}' } as const;

it.each([
  ["typescript", {}],
  ["inference", prompt],
])("a product of %s has what its task says of itself, beside the artifact", (_driver, fields) => {
  const product = productOf({
    ...fields,
    description: " Says it\r\n",
    inputSchemaText: '{"type":"object","properties":{"zone":{"const":-0},"10":{},"2":{}}}',
    outputSchemaText: '{ "type":"\\u006fbject","minProperties":1.0e0 }',
    limitsText: '{"maxTokens":-0,"timeoutMs":5}',
  });
  expect(product.contract).toStrictEqual({
    description: " Says it\r\n",
    input: { type: "object", properties: { zone: { const: -0 }, 10: {}, 2: {} } },
    output: { type: "object", minProperties: 1 },
    limits: { timeoutMs: 5, maxTokens: 0 },
  });
  expect(Object.keys(product.contract.limits)).toEqual(["timeoutMs", "maxTokens"]);
  expect(Object.keys(product.artifact.payload)).not.toContain("description");
});

it("a product follows what a contract says and not how it is spelled, and has no limit that was not given", () => {
  const digests = [
    {},
    { description: "Made up " },
    { inputSchemaText: '{"type":"object","title":"x"}' },
    { outputSchemaText: '{"type":"object","title":"x"}' },
    { outputSchemaText: '{"type":"object","properties":{"zone":{"const":0}}}' },
    { outputSchemaText: '{"type":"object","properties":{"zone":{"const":-0}}}' },
    { limitsText: '{"maxDepth":0}' },
    { limitsText: '{"maxDepth":16}' },
  ].map(fields => productOf(fields).digest);
  expect(new Set(digests).size).toBe(digests.length);

  const spelled = productOf({
    inputSchemaText: ' { "type" : "object" }\r\n',
    limitsText: "\t{ }",
  });
  expect(spelled.digest).toBe(digests[0]);
  expect(spelled.contract.limits).toEqual({});
  const reordered = ['{"maxDepth":1,"maxBytes":2}', '{"maxBytes":2e0,"maxDepth":1.0}'];
  expect(new Set(reordered.map(limitsText => productOf({ limitsText }).digest)).size).toBe(1);
});

it("a task can set each limit that core has, and a product has them in one order", () => {
  const limits: TaskLimits = {
    timeoutMs: 1,
    maxDepth: 2,
    maxConcurrency: 3,
    maxToolCalls: 4,
    maxModelRequests: 5,
    maxTokens: 6,
    maxBytes: 7,
  };
  const limitsText = JSON.stringify(Object.fromEntries(Object.entries(limits).toReversed()));
  expect(prepare({ limitsText })).toMatchObject({ state: "prepared" });
  expect(Object.entries(productOf({ limitsText }).contract.limits)).toEqual(Object.entries(limits));
});

const nested = (depth: number): string => (depth === 0 ? "{}" : `{"type":"array","items":${nested(depth - 1)}}`);
const schemaOf = (item: string) => `{"type":"object","properties":{"a":${item}}}`;
/** A schema whose text in a product has so many bytes. */
const schemaOfSize = (bytes: number) => {
  const empty = '{"type":"object","title":""}';
  return ` ${empty.replace('""', `"${"x".repeat(bytes - empty.length)}"`)} `;
};

it.each<[string, StoredFields, string, string?]>([
  ["description", { description: " \r\n" }, "blank"],
  ["inputSchemaText", { inputSchemaText: "" }, "blank"],
  ["outputSchemaText", { outputSchemaText: "\n" }, "blank"],
  ["inputSchemaText", { inputSchemaText: '{"type":"object","secret"}' }, "malformed"],
  ["outputSchemaText", { outputSchemaText: '{"type":"object","type":"object"}' }, "repeated_name"],
  ["outputSchemaText", { outputSchemaText: '{"type":"object","maximum":1e999}' }, "malformed"],
  ["inputSchemaText", { inputSchemaText: schemaOf(nested(64)) }, "too_deep"],
  ["inputSchemaText", { inputSchemaText: "[]" }, "not_object"],
  ["inputSchemaText", { inputSchemaText: "true" }, "not_object"],
  ["inputSchemaText", { inputSchemaText: "{}" }, "schema_not_object", "/type"],
  ["outputSchemaText", { outputSchemaText: '{"type":["object"]}' }, "schema_not_object", "/type"],
  ["outputSchemaText", { outputSchemaText: '{"__proto__":{"type":"object"}}' }, "schema_not_object", "/type"],
  ["inputSchemaText", { inputSchemaText: schemaOfSize(32_769) }, "schema_too_large"],
  ["inputSchemaText", { inputSchemaText: schemaOf(nested(12)) }, "schema_unsupported"],
  ["inputSchemaText", { inputSchemaText: schemaOf('{"$ref":"secret"}') }, "schema_unsupported"],
  ["inputSchemaText", { inputSchemaText: schemaOf('{"pattern":"secret("}') }, "schema_unsupported"],
  ["outputSchemaText", { outputSchemaText: schemaOf('{"type":"secret"}') }, "schema_unsupported"],
  ["outputSchemaText", { outputSchemaText: '{"type":"object","required":["secret"]}' }, "schema_unsupported"],
  ["limitsText", { limitsText: "" }, "malformed"],
  ["limitsText", { limitsText: "null" }, "not_object"],
  ["limitsText", { limitsText: '{"maxDepth":1,"maxDepth":2}' }, "repeated_name"],
  ["limitsText", { limitsText: '{"maxDepth":1,"secret":2}' }, "unknown_limit"],
  ["limitsText", { limitsText: '{"__proto__":{}}' }, "unknown_limit"],
  ["limitsText", { limitsText: '{"maxTokens":-1}' }, "invalid_limit", "/maxTokens"],
  ["limitsText", { limitsText: '{"maxDepth":1,"timeoutMs":0.5}' }, "invalid_limit", "/timeoutMs"],
  ["limitsText", { limitsText: '{"maxBytes":9007199254740992}' }, "invalid_limit", "/maxBytes"],
  ["limitsText", { limitsText: '{"maxBytes":"secret"}' }, "invalid_limit", "/maxBytes"],
  ["limitsText", { limitsText: '{"maxBytes":null}' }, "invalid_limit", "/maxBytes"],
])("a task whose %s cannot be used is refused for it, the same each time (%#)", (field, fields, code, pointer) => {
  const refused = {
    state: "refused",
    diagnostic: {
      subject: { kind: "task", taskId: "a", field },
      code,
      message: expect.not.stringContaining("secret") as string,
      ...(pointer !== undefined && { pointer }),
    },
  };
  for (const task of [fields, { ...prompt, ...fields }]) {
    expect(prepare(task)).toStrictEqual(refused);
    expect(prepare(task)).toStrictEqual(refused);
  }
});

it("a contract is taken up to its bounds", () => {
  const description = "é".repeat(32_768);
  const limitsText = '{"maxBytes":9007199254740991}'.padEnd(65_536);
  const inputSchemaText = schemaOfSize(32_768).padEnd(1_048_576);
  const outputSchemaText = schemaOf(nested(11));
  const { contract } = productOf({ description, limitsText, inputSchemaText, outputSchemaText });
  expect(contract.description).toBe(description);
  expect(contract.limits).toEqual({ maxBytes: Number.MAX_SAFE_INTEGER });
  for (const [field, text] of Object.entries({
    description: description + "x",
    limitsText: limitsText + " ",
    inputSchemaText: inputSchemaText + " ",
    outputSchemaText: inputSchemaText + " ",
  })) {
    // A blank description would be told first if the sizes were not.
    const others = field === "description" ? {} : { description: "" };
    expect(prepare({ ...others, [field]: text })).toMatchObject({
      diagnostic: { subject: { field }, code: "text_too_large" },
    });
  }
});

it("the first field that is wrong is told, in the order in which an author fills them", () => {
  const wrong = {
    description: "",
    inputSchemaText: "",
    outputSchemaText: "",
    limitsText: "",
    options: "",
    source: "broken (",
  };
  const right = { ...plainContract, options: "{}" };
  const told: unknown[] = [];
  let task: StoredFields = wrong;
  for (const field of Object.keys(wrong) as (keyof typeof wrong)[]) {
    const outcome = prepare(task);
    told.push(outcome.state === "refused" ? outcome.diagnostic.subject.field : outcome.state);
    task = field === "source" ? task : { ...task, [field]: right[field] };
  }
  expect(told).toEqual(Object.keys(wrong));
});

it("a failure of the host while a schema is checked is no mistake of the author", () => {
  const failure = new Error("Expected a supported object-root JSON Schema. Exceeded the 32 KiB schema limit.");
  const byteLength = vi.spyOn(Buffer, "byteLength");
  onTestFinished(() => {
    byteLength.mockRestore();
  });
  // Core measures a schema before it compiles it.
  const measured = '{"type":"object","title":"measured"}';
  byteLength.mockImplementation(text => {
    if (text === measured && new Error().stack?.includes("compileSchema")) {
      throw failure;
    }
    return new TextEncoder().encode(text as string).byteLength;
  });
  expect(() => prepare({ inputSchemaText: measured })).toThrow(failure);
});
