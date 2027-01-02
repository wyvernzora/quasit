import { expect, test } from "vitest";

import { JsonField } from "../../src/json/field.js";
import { markup } from "../support/markup.js";

test("until the editor is there the text is in a plain field, as it is and with its error", () => {
  const text = '{"n": 9007199254740993,\n "n": 1.0, "odd": 1e3}';
  const props = { name: "input", label: "Input", text, schema: undefined, onChange: () => undefined };
  const html = markup(JsonField, { ...props, error: "Refused" });
  expect(html).toContain(text.replaceAll('"', "&quot;") + "</textarea>");
  expect(html).toContain('id="wf-input" aria-invalid="true" aria-describedby="error-wf-input" aria-label="Input"');
  expect(html).not.toContain("disabled");
});
