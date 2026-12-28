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
  ["deprecated", { deprecated: true }],
  ["readOnly", { readOnly: true }],
  ["writeOnly", { writeOnly: true }],
  ["$anchor", { $anchor: "here" }],
  ["$dynamicAnchor", { $dynamicAnchor: "here" }],
  ["$defs", { $defs: definitions }],
  ["definitions", { definitions }],
  ["$defs and a description", { $defs: definitions, description: "Any value" }],
])("a schema with only %s admits any JSON value and is unknown", async (_, v) => {
  const checked = await check(`(): Output => ({ v: "s" })`, holding(v));
  expect(checked.problems).toEqual([]);
  expect(declared(checked.declarations)).toMatch(/\n {2}v: unknown;\n\};\n$/);
});

test("an unknown item or additional property keeps its description as the comment", async () => {
  const output = {
    type: "object",
    properties: {
      list: { type: "array", items: { description: "An item" } },
      map: { type: "object", additionalProperties: { description: "An entry" } },
    },
    additionalProperties: false,
  };
  const checked = await check(`(): Output => ({ list: [1, "x", null], map: { a: "b" } })`, output);
  expect(checked.problems).toEqual([]);
  expect(checked.declarations).toContain("  /**\n   * Items: An item\n   */\n  list?: unknown[];\n");
  expect(checked.declarations).toContain(
    "  map?: {\n    /**\n     * An entry\n     */\n    [k: string]: unknown;\n  };\n",
  );
});

test("unchanged: a schema with no keyword left is typed as the converter types it, alone or in allOf and anyOf", async () => {
  const types = async (v: Json) => declared((await check("(): Output => ({ v: '' })", holding(v))).declarations);
  const output = (type: string) => `export type Output = {\n  v: ${type};\n};\n`;
  expect(await types({})).toBe(output("unknown"));
  expect(await types({ title: "T", default: 1 })).toBe(output("unknown"));
  expect(await types(true)).toBe(output("unknown"));
  expect(await types({ allOf: [{}, { type: "string" }] })).toBe(output("string"));
  expect(await types({ anyOf: [{}, { type: "string" }] })).toBe(output("unknown"));
});

test.each(["$defs", "definitions"])(
  "unchanged: a reference to an annotations-only definition in %s is typed as the converter types it",
  async keyword => {
    const output = (v: JsonObject) => ({ ...holding(v), [keyword]: { x: { description: "any" } } });
    const ref = `#/${keyword}/x`;
    const typed = await check(`(): Output => ({ v: "s" })`, output({ $ref: ref, type: "string" }));
    expect(declared(typed.declarations)).toBe("export type Output = {\n  /**\n   * any\n   */\n  v: string;\n};\n");
    const wrong = await check(`(): Output => ({ v: 3 })`, output({ $ref: ref, type: "string" }));
    expect(wrong.problems).toMatchObject([{ code: "TS2322" }]);
    // The definition alone still becomes an open object, as it did before.
    const plain = await check(`(): Output => ({ v: {} })`, output({ $ref: ref }));
    expect(declared(plain.declarations)).toBe(
      "export type Output = {\n  /**\n   * any\n   */\n  v: {\n    [k: string]: unknown;\n  };\n};\n",
    );
  },
);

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
