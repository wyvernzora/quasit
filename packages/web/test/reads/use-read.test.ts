import { expect, test, vi } from "vitest";

import { firstFailure, pageReads, readFor } from "../../src/reads/use-read.js";

test("a workflow's page reads only for the workflow open while the screens show", () => {
  expect(pageReads(true, "w1")).toBe("w1");
  expect(pageReads(true, undefined)).toBeUndefined();
  expect(pageReads(false, "w1")).toBeUndefined();
});

test("an answer or a failure that arrives after its read was stopped is dropped, and one before it is kept", async () => {
  const set = vi.fn();
  const late = Promise.withResolvers<string>();
  readFor(() => late.promise, "w1", set)();
  late.resolve("old");
  const failed = Promise.withResolvers<string>();
  readFor(() => failed.promise, "w1", set)();
  failed.reject(new Error("gone"));
  readFor(() => Promise.resolve("new"), "w2", set);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(set.mock.calls).toEqual([[{ key: "w2", data: "new" }]]);
});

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
