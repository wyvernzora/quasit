import { expect, test } from "vitest";

import { findCall } from "../src/failure.js";
import { callTree } from "../src/trace.js";

import { failedAfterEffect } from "./traces.js";

const failed = callTree(failedAfterEffect, "failed");

test("a call is found by its ID at any depth", () => {
  expect(findCall(failed, "kv")?.name).toBe("kv/set");
  expect(findCall(failed, "root")?.name).toBe(failed[0]?.name);
  expect(findCall(failed, "nobody")).toBeUndefined();
});
