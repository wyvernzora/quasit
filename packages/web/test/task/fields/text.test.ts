import { expect, test } from "vitest";

import { fromTextArea, inTextArea } from "../../../src/task/fields/text.js";

test("an edit in a text area keeps the line ends and all else of a text", () => {
  expect(inTextArea(" a: [\r\n\tb ")).toBe(" a: [\n\tb ");
  expect(fromTextArea("a\r\nb", " a: [\n\tb \n")).toBe(" a: [\r\n\tb \r\n");
  expect(fromTextArea("a\nb", " a: [\n\tb ")).toBe(" a: [\n\tb ");
});

test("a text whose lines end in a lone carriage return keeps them", () => {
  expect(inTextArea("a\rb\r\n\rc")).toBe("a\nb\n\nc");
  expect(fromTextArea("a\rb", "a\nb!")).toBe("a\rb!");
});

test("a text that is cleared and brought back has the line ends of the original", () => {
  const original = "a\r\nb\r\n";
  const cleared = fromTextArea(original, "");
  expect(inTextArea(cleared)).toBe("");
  expect(fromTextArea(original, "a\nb\n")).toBe(original);
});
