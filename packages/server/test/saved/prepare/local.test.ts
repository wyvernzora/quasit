import { createHash } from "node:crypto";

import { expect, it } from "vitest";

import { type JsonObject, type TaskFormat, TaskRefusal } from "@quasit/core";
import { maxModuleBytes } from "@quasit/driver-typescript";

import { type LocalFields, prepareLocal } from "../../../src/saved/prepare/local.js";
import { decodeProduct } from "../../../src/saved/prepare/product.js";
import { taskFormats } from "../../../src/server/drivers.js";
import { parsedContract } from "../../support/saved/contract.js";

const inference: LocalFields = {
  driver: "inference",
  source: "Größe 🦊\r\nAnswer.\n",
  contract: parsedContract,
  options: { reasoningEffort: "low", model: "test/model" },
  abi: "inference-2",
};
const typescript: LocalFields = {
  driver: "typescript",
  source: "export default (input: object) => input;",
  contract: parsedContract,
  options: {},
  abi: "typescript-2",
};

function registered({ driver }: LocalFields) {
  const format = taskFormats[driver];
  if (!format) {
    throw new Error("Not registered: " + driver);
  }
  return format;
}

const prepare = (fields: LocalFields) => prepareLocal(fields, registered(fields));

function productOf(fields: LocalFields) {
  const preparation = prepare(fields);
  if (preparation.state === "refused") {
    throw new Error("Refused: " + preparation.diagnostic.message);
  }
  const { abi, driver } = fields;
  return decodeProduct(preparation.bytes, { abi, driver, digest: preparation.digest });
}

/** The description, both schemas and the limits. */
const contractText = '"Made up",{"type":"object"},{"type":"object"},{}';

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** A format that throws `failure` where it reads the options, or where it reads the source. */
const failing = (failure: unknown, field: "options" | "source"): TaskFormat => {
  const fail = () => {
    throw failure;
  };
  return { file: "task.md", prepare: field === "options" ? fail : () => fail };
};

const making = (payload: unknown): TaskFormat => ({
  file: "task.md",
  prepare: () => () => ({ version: 1, payload: payload as JsonObject }),
});

it("another prompt under the same options gives other instructions and another digest", () => {
  const before = productOf(inference);
  const after = productOf({ ...inference, source: "Größe 🦊\nAnswer.\n" });

  expect(before.artifact.payload.instructions).toBe("Größe 🦊\r\nAnswer.\n");
  expect(after.artifact.payload.instructions).toBe("Größe 🦊\nAnswer.\n");
  expect(after.options).toEqual(before.options);
  expect(after.digest).not.toBe(before.digest);
});

it("the digest is of the exact text of the ABI, the driver, the contract, the options and the artifact", () => {
  const prompted = productOf(inference);
  const payload = { instructions: inference.source, model: "test/model", reasoningEffort: "low" };
  const { abi, driver, contract, options } = inference;
  const said = { abi, driver, contract, options };
  expect(prompted).toStrictEqual({ ...said, artifact: { version: 1, payload }, digest: prompted.digest });
  expect(prompted.digest).toBe(
    sha256(
      `["quasit saved product",2,"inference-2","inference",${contractText},` +
        '{"reasoningEffort":"low","model":"test/model"},1,' +
        '{"instructions":"Größe 🦊\\r\\nAnswer.\\n","model":"test/model","reasoningEffort":"low"}]',
    ),
  );

  const compiled = productOf(typescript);
  expect(compiled.artifact).toStrictEqual({ version: 1, payload: { source: "export default (input) => input;\n" } });
  expect(compiled.digest).toBe(
    sha256(
      `["quasit saved product",2,"typescript-2","typescript",${contractText},{},1,` +
        '{"source":"export default (input) => input;\\n"}]',
    ),
  );
});

it.each([
  ["export default (input: object) => {", { code: "TS1005", message: "'}' expected.", line: 1, column: 36 }],
  [
    "import 'node:fs'; export default () => 1",
    { code: "not_self_contained", message: "task.ts must be self-contained" },
  ],
  [
    "export default 123",
    { code: "no_default_function", message: "task.ts must default-export a function (input, { tools })" },
  ],
  [
    "export default () => 1; export default () => 2;",
    { code: "invalid_module", message: "Duplicate export 'default'" },
  ],
])("invalid source after a valid one is refused without a product: %s", (source, problem) => {
  expect(prepare(typescript).state).toBe("prepared");

  const refused = prepare({ ...typescript, source });
  expect(refused).toStrictEqual({ state: "refused", diagnostic: { field: "source", ...problem } });
  expect(prepare({ ...typescript, source })).toStrictEqual(refused);
});

it.each([
  [{}, { code: "model_missing", message: "Expected nonempty text at /model", pointer: "/model" }],
  [{ model: "model" }, { code: "model_malformed", message: "Expected provider/model at /model", pointer: "/model" }],
  [
    { model: "test/model", reasoningEffort: "most" },
    {
      code: "reasoning_effort_unknown",
      message: "Expected one of off, minimal, low, medium, high, xhigh, max at /reasoningEffort",
      pointer: "/reasoningEffort",
    },
  ],
])("invalid inference options are a diagnostic: %j", (options, problem) => {
  expect(prepare({ ...inference, options })).toStrictEqual({
    state: "refused",
    diagnostic: { field: "options", ...problem },
  });
});

it.each([
  ["options", "Expected nonempty text at /model"],
  ["source", "task.ts:1:36: '}' expected."],
  ["source", "task.ts must be self-contained"],
] as const)("a failure of the host with the text of a refusal of the %s is thrown as it is: %s", (field, text) => {
  for (const failure of [new Error(text), Object.assign(new SyntaxError(text), { raisedAt: 1 })]) {
    let thrown: unknown;
    try {
      thrown = prepareLocal(inference, failing(failure, field));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(failure);
  }
});

it("the message of a diagnostic is cut to 512 characters, never within one", () => {
  const refusal = new TaskRefusal("a".repeat(511) + "🦊", { field: "source", reason: "long" });
  expect(prepareLocal(inference, failing(refusal, "source"))).toStrictEqual({
    state: "refused",
    diagnostic: { field: "source", code: "long", message: "a".repeat(511) + "\u{FFFD}" },
  });
});

it.each([
  {},
  { instructions: " " },
  { instructions: "Read" },
  { instructions: "Read", model: "test/other", reasoningEffort: "low" },
  { instructions: "Read", model: "test/model", reasoningEffort: "low", more: undefined },
])("what a faulty format makes is no mistake of the author: %o", payload => {
  expect(() => prepareLocal(inference, making(payload))).toThrow("The task format made no artifact of its driver");
});

it("a source that comes to more than a product may have is refused at the exact byte", () => {
  const preparation = prepare(inference);
  const size = preparation.state === "prepared" ? preparation.bytes.length : 0;
  expect(prepareLocal(inference, registered(inference), size)).toStrictEqual(preparation);
  expect(prepareLocal(inference, registered(inference), size - 1)).toStrictEqual({
    state: "refused",
    diagnostic: { field: "source", code: "product_too_large", message: "This comes to more than a task may have" },
  });
});

it("a compiled module is refused at the first byte that the sandbox would not run", () => {
  const compiled = (bytes: number) => prepareLocal(typescript, making({ source: "é".padEnd(bytes - 1, "x") }));
  expect(compiled(maxModuleBytes)).toMatchObject({ state: "prepared" });
  expect(compiled(maxModuleBytes + 1)).toStrictEqual({
    state: "refused",
    diagnostic: { field: "source", code: "module_too_large", message: "This compiles to more than a run accepts" },
  });
});

it("the product follows the source, the settings and the ABI", () => {
  const signed = (zero: string) => ({ ...typescript, source: `export default () => ({ zero: ${zero} });` });
  const digests = [
    inference,
    { ...inference, source: inference.source.replace("\r\n", "\n") },
    { ...inference, options: { reasoningEffort: "low", model: "test/other" } },
    { ...inference, abi: "inference-3" },
    signed("0"),
    signed("-0"),
  ].map(fields => productOf(fields).digest);
  expect(new Set(digests).size).toBe(digests.length);
});

it("the same fields give the same product whatever the task is called", () => {
  const named = (name: string) => productOf({ ...inference, name } as LocalFields);
  expect(named("support/route")).toStrictEqual(named("billing/route"));
  expect(named("support/route")).toStrictEqual(productOf(inference));
});
