import { expect, test } from "vitest";

import { afterAddress, afterError } from "../../src/shell/boundary-state.js";

test("a render error is kept by its message, and a new address drops it so its screen shows again", () => {
  expect(afterError(new RangeError("Maximum call stack size exceeded"))).toEqual({
    error: "Maximum call stack size exceeded",
  });
  expect(afterError("thrown text")).toEqual({ error: "thrown text" });
  const failed = { at: "#runs/a", error: "boom" };
  expect(afterAddress({ at: "#runs/a" }, failed)).toBeNull();
  expect(afterAddress({ at: "#tasks" }, failed)).toEqual({ at: "#tasks", error: undefined });
});
