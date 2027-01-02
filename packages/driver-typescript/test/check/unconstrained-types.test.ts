import { expect, test, vi } from "vitest";

import type { Json, JsonObject } from "@quasit/core";
import { checkTasks } from "@quasit/driver-typescript";

vi.setConfig({ testTimeout: 60_000 });

const empty = { type: "object", properties: {}, additionalProperties: false };

/** Check one task whose default export is `body` against its own output schema. */
async function check(body: string, output: JsonObject) {
  const source = `import type { Input, Output, Context } from "./types.js";\nexport default ${body};\n`;
  const [checked] = await checkTasks([{ source, input: empty, output, tools: [] }], new AbortController().signal);
  if (!checked) {
    throw new Error("No answer");
  }
  return checked;
}

/** An output whose one required property `v` has the schema given. */
const holding = (v: Json) => ({
  type: "object",
  properties: { v },
  required: ["v"],
  additionalProperties: false,
});

/** The declaration of `Output` in a task's generated types. */
const declared = (text = "") => /export type Output = \{\n[^]*?\n\};\n/.exec(text)?.[0];

const definitions = { x: { type: "string" } };
test.each([
  ["description", { description: "Any value" }],
  ["$defs and a description", { $defs: definitions, description: "Any value" }],
  ["a remark of a vendor and a description", { "x-note": { $ref: "./none.json" }, description: "Any value" }],
])("a schema with only %s admits any JSON value and is unknown", async (_, v) => {
  const checked = await check(`(): Output => ({ v: "s" })`, holding(v));
  expect(checked.problems).toEqual([]);
  expect(declared(checked.declarations)).toMatch(/\n {2}v: unknown;\n\};\n$/);
});

test("a schema with properties and no type stays an open object", async () => {
  const output = {
    type: "object",
    properties: { v: { description: "Some", properties: { a: { type: "string" } } } },
    additionalProperties: false,
  };
  const checked = await check(`(): Output => ({ v: { a: "x" } })`, output);
  expect(checked.problems).toEqual([]);
  expect(checked.declarations).toContain(
    "  /**\n   * Some\n   */\n  v?: {\n    a?: string;\n    [k: string]: unknown;\n  };\n",
  );
  expect((await check(`(): Output => ({ v: "s" })`, output)).problems).toMatchObject([{ code: "TS2322" }]);
});
