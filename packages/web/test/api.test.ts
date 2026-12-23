import { expect, test } from "vitest";

import { runPath } from "../src/api.js";

test("a run's path escapes its ID as one segment, so a slash in it cannot reach another route", () => {
  expect(runPath("3490d2f2-6c7a")).toBe("/runs/3490d2f2-6c7a");
  expect(runPath("a/source/b")).toBe("/runs/a%2Fsource%2Fb");
});
