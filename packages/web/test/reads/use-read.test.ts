import { expect, test } from "vitest";

import { firstFailure } from "../../src/reads/use-read.js";

test("the failure shown is the first read's that failed, with its own retry", () => {
  const reload = () => undefined;
  const fine = { reload: () => undefined };
  expect(
    firstFailure([
      ["The tasks", fine],
      ["The tools", { error: "down", reload }],
    ]),
  ).toEqual({
    what: "The tools",
    error: "down",
    onRetry: reload,
  });
  expect(
    firstFailure([
      ["The tasks", { error: "first", reload }],
      ["The tools", { error: "second", reload }],
    ]),
  ).toMatchObject({ what: "The tasks", error: "first" });
  expect(firstFailure([["The tasks", fine]])).toBeUndefined();
});
