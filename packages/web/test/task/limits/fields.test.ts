import { expect, test } from "vitest";

import { ceilingNote, limitFields } from "../../../src/task/limits/fields.js";

const labels = (...args: Parameters<typeof limitFields>) => limitFields(...args).map(({ label }) => label);

test("a file gets the timeout's field first, then one for each other limit it has, in its order", () => {
  expect(labels(new Map(), [])).toEqual(["Timeout per run"]);
  expect(
    labels(
      new Map([
        ["maxToolCalls", 10],
        ["timeoutMs", 5],
        ["maxDepth", 2],
      ]),
      [],
    ),
  ).toEqual(["Timeout per run", "maxToolCalls", "maxDepth"]);
});

test("the field of a limit just cleared stays in its place while it is kept", () => {
  expect(labels(new Map([["maxDepth", 2]]), ["maxToolCalls", "maxDepth"])).toEqual([
    "Timeout per run",
    "maxToolCalls",
    "maxDepth",
  ]);
});

test("a limit other than the timeout reads and shows a whole number", () => {
  const field = limitFields(new Map([["maxBytes", 1]]), []).at(1);
  expect(field?.isKey).toBe(true);
  expect(field?.textOf(120_000)).toBe("120000");
  expect(field?.read(" 0120 ")).toBe(120);
  for (const text of ["", "1.5", "-1", "1e3", "2m", "9007199254740993"]) {
    expect(field?.read(text)).toBeUndefined();
  }
});

test("a limit above the server's says what that allows, in the field's own words", () => {
  const [timeout, depth] = limitFields(new Map([["maxDepth", 2]]), []);
  if (timeout === undefined || depth === undefined) {
    throw new Error("The timeout and each limit of the file get a field");
  }
  expect(ceilingNote(timeout, 7_200_000, 1_800_000)).toBe("The server allows less: 30m.");
  expect(ceilingNote(depth, 1, 0)).toBe("The server allows less: 0.");
  expect(ceilingNote(depth, 2, 2)).toBeUndefined();
  expect(ceilingNote(depth, 1, 2)).toBeUndefined();
  expect(ceilingNote(depth, undefined, 2)).toBeUndefined();
  expect(ceilingNote(depth, 2, undefined)).toBeUndefined();
});
