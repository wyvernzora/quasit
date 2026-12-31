import { createHash } from "node:crypto";

import { expect, it } from "vitest";

import type { JsonObject, TaskFormat } from "@quasit/core";

import { type LocalFields, prepareLocal } from "../../../src/saved/prepare/local.js";
import { taskFormats } from "../../../src/server/drivers.js";

const inference: LocalFields = {
  driver: "inference",
  source: "Größe 🦊\r\nAnswer.\n",
  options: { reasoningEffort: "low", model: "test/model" },
  abi: "inference-1",
};
const typescript: LocalFields = {
  driver: "typescript",
  source: "export default (input: object) => input;",
  options: {},
  abi: "typescript-1",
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
  return preparation.product;
}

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

it("the digest is of the exact text of the ABI, the driver, the options and the artifact", () => {
  const prompted = productOf(inference);
  const payload = { instructions: inference.source, model: "test/model", reasoningEffort: "low" };
  const { abi, driver, options } = inference;
  expect(prompted).toStrictEqual({ abi, driver, options, artifact: { version: 1, payload }, digest: prompted.digest });
  expect(prompted.digest).toBe(
    sha256(
      '["quasit saved product",1,"inference-1","inference",{"reasoningEffort":"low","model":"test/model"},1,' +
        '{"instructions":"Größe 🦊\\r\\nAnswer.\\n","model":"test/model","reasoningEffort":"low"}]',
    ),
  );

  const compiled = productOf(typescript);
  expect(compiled.artifact).toStrictEqual({ version: 1, payload: { source: "export default (input) => input;\n" } });
  expect(compiled.digest).toBe(
    sha256(
      '["quasit saved product",1,"typescript-1","typescript",{},1,{"source":"export default (input) => input;\\n"}]',
    ),
  );
});

it.each([
  ["export default (input: object) => {", /^task\.ts:1:\d+: /],
  ["import 'node:fs'; export default () => 1", /^task\.ts must be self-contained$/],
  ["export default 123", /^task\.ts must default-export a function/],
  ["export default () => 1; export default () => 2;", /^task\.ts: Duplicate export 'default'$/],
])("invalid source after a valid one is refused without a product: %s", (source, message) => {
  expect(prepare(typescript).state).toBe("prepared");

  const refused = prepare({ ...typescript, source });
  expect(refused).toStrictEqual({
    state: "refused",
    diagnostic: { field: "source", message: expect.stringMatching(message) as string },
  });
  expect(prepare({ ...typescript, source })).toStrictEqual(refused);
});

it.each([
  [{}, "Expected nonempty text at /model"],
  [{ model: "model" }, "Expected provider/model at /model"],
  [
    { model: "test/model", reasoningEffort: "most" },
    "Expected one of off, minimal, low, medium, high, xhigh, max at /reasoningEffort",
  ],
])("invalid inference options are a diagnostic: %j", (options, message) => {
  expect(prepare({ ...inference, options })).toStrictEqual({
    state: "refused",
    diagnostic: { field: "options", message },
  });
});

it.each(["options", "source"] as const)("an unexpected failure while reading the %s is thrown as it is", field => {
  // Each is like an authored mistake in one way only: by its kind, or by the text that the other field's has.
  const elsewhere = field === "options" ? "task.ts must be self-contained" : "Expected nonempty text at /model";
  for (const failure of [new Error("The worker is gone"), new SyntaxError("Unexpected end"), new Error(elsewhere)]) {
    let thrown: unknown;
    try {
      prepareLocal(inference, failing(failure, field));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(failure);
  }
});

it.each([{ a: undefined }, { a: NaN }, { a: Array(1) }, { a: new Date(0) }])(
  "a product that JSON text would change is thrown out: %o",
  payload => {
    expect(() => prepareLocal(inference, making(payload))).toThrow("The executable product is not JSON data");
  },
);

it("the same fields give the same product whatever the task is called", () => {
  const named = (name: string) => productOf({ ...inference, name } as LocalFields);
  expect(named("support/route")).toStrictEqual(named("billing/route"));
  expect(named("support/route")).toStrictEqual(productOf(inference));
});
