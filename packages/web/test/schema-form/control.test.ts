import { expect, test } from "vitest";

import { SchemaControl } from "../../src/schema-form/control.js";
import { fieldsOf } from "../../src/schema-form/fields.js";
import { markup, textOf } from "../support/markup.js";

const properties = { title: { type: "string" }, note: { type: "string" }, count: { type: "integer" } };
const schema = { type: "object", properties, required: ["title", "count"], additionalProperties: false };
const fields = fieldsOf(schema, undefined) ?? [];

test("only a text that is required and empty is marked, without being refused", () => {
  const shown = (name: string, value: string) => {
    const field = fields.find(one => one.name === name);
    return markup(SchemaControl, { field, name, value, error: undefined, onChange: () => undefined } as never);
  };
  const rows = [shown("title", ""), shown("title", "a"), shown("note", ""), shown("count", "")];
  expect(rows.map(textOf).map(text => text.trim())).toEqual(["Empty", "", "", ""]);
  expect(rows[0]).toContain('aria-invalid="false"');
});
