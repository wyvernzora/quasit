import { expect, test, vi } from "vitest";

import { isChanged, shownIn, typeInto, type Write } from "../../../src/task/contract/edit.js";

const file = (input: string) => "driver: a\ninput:\n  " + input + "\noutput:\n  b: 1\n";

test("a text that is a mapping is written, and held with the schema the file then has", () => {
  const write = vi.fn<Write>(() => ({ text: file("type: strin") }));
  expect(typeInto("input", "type: strin\n\n", "type: string", write)).toEqual({
    text: "type: strin\n\n",
    schema: "type: strin",
  });
  expect(write.mock.calls).toEqual([["input", "type: strin\n\n"]]);
});

test('the text "a: 1\\nb: [" is held with an error and not written', () => {
  const write = vi.fn<Write>();
  expect(typeInto("input", "a: 1\nb: [", "a: 1", write)).toEqual({
    text: "a: 1\nb: [",
    schema: "a: 1",
    error: "Error, line 2: This line is not valid YAML. Check its indentation. Nothing is saved until it parses.",
  });
  expect(write).not.toHaveBeenCalled();
});

test("a text whose write is refused is held with why, over the schema the file still has", () => {
  expect(typeInto("input", "a: 2", "a: 1", () => ({ refusal: "No." }))).toEqual({
    ...{ text: "a: 2", schema: "a: 1", error: "Error: No. Nothing is saved until it can." },
  });
});

test("a box shows what was typed until the file has another schema, or for as long as that is in error", () => {
  const typed = { text: "a: 1\n", schema: "a: 1" };
  expect(shownIn(undefined, "a: 1")).toEqual({ text: "a: 1", schema: "a: 1" });
  expect(shownIn(typed, "a: 1")).toBe(typed);
  expect(shownIn(typed, "a: 2")).toEqual({ text: "a: 2", schema: "a: 2" });
  const wrong = { text: "a", schema: "a: 1", error: "No." };
  expect(shownIn(wrong, "a: 2")).toBe(wrong);
});

test("a contract is changed when a schema differs from Published's, whatever else in the file does", () => {
  expect(isChanged(file("a: 1"), file("a: 1"))).toBe(false);
  expect(isChanged(file("a: 1") + "limits:\n  maxDepth: 1\n", file("a: 1"))).toBe(false);
  expect(isChanged(file("a: 2"), file("a: 1"))).toBe(true);
  expect(isChanged(file("a: 1").replace("b: 1", "b: 2"), file("a: 1"))).toBe(true);
});

test("without a schema to compare, a contract is changed when the file is", () => {
  const flow = "{ input: {} }";
  expect(isChanged(flow, flow)).toBe(false);
  expect(isChanged(flow, "{ input: {}, output: {} }")).toBe(true);
  expect(isChanged("input: [", file("a: 1"))).toBe(true);
  expect(isChanged(file("a: 1"), undefined)).toBe(true);
  expect(isChanged(null, file("a: 1"))).toBe(true);
});
