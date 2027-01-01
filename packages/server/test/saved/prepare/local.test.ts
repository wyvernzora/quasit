import { createHash } from "node:crypto";

import { expect, it } from "vitest";

import { type JsonObject, type TaskFormat } from "@quasit/core";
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
  abi: "inference-3",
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

it("the digest is of the exact text of the ABI, the driver, the contract, the options and the artifact", () => {
  const prompted = productOf(inference);
  const payload = { instructions: inference.source, model: "test/model", reasoningEffort: "low" };
  const { abi, driver, contract, options } = inference;
  const said = { abi, driver, contract, options };
  expect(prompted).toStrictEqual({ ...said, artifact: { version: 1, payload }, digest: prompted.digest });
  expect(prompted.digest).toBe(
    sha256(
      `["quasit saved product",2,"inference-3","inference",${contractText},` +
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
])("invalid source after a valid one is refused without a product: %s", (source, problem) => {
  expect(prepare(typescript).state).toBe("prepared");

  const refused = prepare({ ...typescript, source });
  expect(refused).toStrictEqual({ state: "refused", diagnostic: { field: "source", ...problem } });
  expect(prepare({ ...typescript, source })).toStrictEqual(refused);
});

it.each([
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

it.each([{}, { instructions: "Read", model: "test/other", reasoningEffort: "low" }])(
  "what a faulty format makes is no mistake of the author: %o",
  payload => {
    expect(() => prepareLocal(inference, making(payload))).toThrow("The task format made no artifact of its driver");
  },
);

it("a source that comes to more than a product may have is refused at the exact byte", () => {
  const preparation = prepare(inference);
  const size = preparation.state === "prepared" ? preparation.bytes.length : 0;
  expect(prepareLocal(inference, registered(inference), size)).toStrictEqual(preparation);
  expect(prepareLocal(inference, registered(inference), size - 1)).toStrictEqual({
    state: "refused",
    diagnostic: { field: "source", code: "product_too_large", message: "This comes to more than a task may have" },
  });
});

it("a model whose requests could be neither checked nor charged is refused", () => {
  const options = { model: "amazon-bedrock/some-model" };
  expect(prepareLocal({ ...inference, options }, registered(inference))).toStrictEqual({
    state: "refused",
    diagnostic: {
      ...{ field: "options", code: "model_unsupported", pointer: "/model" },
      message: "No run can ask a model of Amazon Bedrock",
    },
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
