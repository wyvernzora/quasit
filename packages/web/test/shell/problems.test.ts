import { expect, test } from "vitest";

import { problemsLabel } from "../../src/shell/problems.js";

test("the problems are counted in words, one in the singular", () => {
  expect(problemsLabel(1)).toBe("1 problem");
  expect(problemsLabel(2)).toBe("2 problems");
  expect(problemsLabel(12)).toBe("12 problems");
});

test("no problem shows no label", () => {
  expect(problemsLabel(0)).toBeUndefined();
});
