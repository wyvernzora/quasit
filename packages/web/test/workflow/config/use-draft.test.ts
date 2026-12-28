import { expect, test } from "vitest";

import { afterSave } from "../../../src/workflow/config/use-draft.js";

test("a finished save drops only the draft it sent: not another page's, nor one typed in since", () => {
  const sent = { name: "a" };
  expect(afterSave({ key: "w1", value: sent }, "w1", sent)).toBeUndefined();
  const other = { key: "w2", value: sent };
  expect(afterSave(other, "w1", sent)).toBe(other);
  const typed = { key: "w1", value: { name: "ab" } };
  expect(afterSave(typed, "w1", sent)).toBe(typed);
  expect(afterSave(undefined, "w1", sent)).toBeUndefined();
});
