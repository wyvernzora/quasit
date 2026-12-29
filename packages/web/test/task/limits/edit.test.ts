import { expect, test, vi } from "vitest";

import { shownIn, textBefore, typeInto, type Write } from "../../../src/task/limits/edit.js";
import { limitFields } from "../../../src/task/limits/fields.js";

const [timeout, depth] = limitFields(new Map([["maxDepth", 2]]), []);
if (timeout === undefined || depth === undefined) {
  throw new Error("The timeout and each limit of the file get a field");
}

const writes = (refusal?: string) => vi.fn<Write>(() => refusal);

test("a text that reads as another number is written, and an empty one takes the limit out", () => {
  const write = writes();
  expect(typeInto(timeout, "2m", 30_000, write)).toEqual({ text: "2m", amount: 120_000 });
  expect(typeInto(timeout, " ", 120_000, write)).toEqual({ text: " ", amount: undefined });
  typeInto(depth, "3", 2, write);
  expect(write.mock.calls).toEqual([
    ["timeoutMs", 120_000],
    ["timeoutMs", undefined],
    ["maxDepth", 3],
  ]);
});

test("a text that reads as the number the file has is held without a write", () => {
  const write = writes();
  expect(typeInto(timeout, "30000ms", 30_000, write)).toEqual({ text: "30000ms", amount: 30_000 });
  expect(typeInto(timeout, "", undefined, write)).toEqual({ text: "", amount: undefined });
  expect(write).not.toHaveBeenCalled();
});

test("a text that does not read is held with an error and not written", () => {
  const write = writes();
  const typed = { text: "30", amount: 30_000, error: "Enter a time such as 30s or 2m." };
  expect(typeInto(timeout, "30", 30_000, write)).toEqual(typed);
  expect(write).not.toHaveBeenCalled();
});

test("a text whose write is refused is held with why, over the number the file still has", () => {
  expect(typeInto(timeout, "2m", 30_000, writes("No."))).toEqual({ text: "2m", amount: 30_000, error: "No." });
});

test("a field shows what was typed until the file has another number, then the file's", () => {
  const typed = { text: "60s", amount: 60_000 };
  expect(shownIn(timeout, undefined, 60_000).text).toBe("1m");
  expect(shownIn(timeout, typed, 60_000)).toBe(typed);
  const wrong = { text: "3", amount: undefined, error: "No." };
  expect(shownIn(timeout, wrong, undefined)).toBe(wrong);
  expect(shownIn(timeout, typed, 5000)).toEqual({ text: "5s", amount: 5000 });
  expect(shownIn(timeout, { text: "6", amount: 60_000, error: "No." }, undefined)).toEqual({ text: "" });
});

test("a field's next keystroke changes the text from before its first, unless the file or the field is another", () => {
  const last = { key: "maxDepth", before: "first", after: "last" } as const;
  expect(textBefore(last, "maxDepth", "last")).toBe("first");
  expect(textBefore(last, "maxDepth", "changed elsewhere")).toBe("changed elsewhere");
  expect(textBefore(last, "timeoutMs", "last")).toBe("last");
  expect(textBefore(undefined, "timeoutMs", "last")).toBe("last");
});
