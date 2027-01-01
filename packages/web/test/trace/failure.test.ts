import { expect, test } from "vitest";

import type { RunEvent } from "@quasit/api";

import { runError } from "../../src/trace/failure.js";
import { callTree } from "../../src/trace/call-tree.js";
import { failedAfterEffect } from "../support/traces.js";

const failed = callTree(failedAfterEffect, "failed");

test("a run that ended with an error before its first call shows that error, and one with a call does not", () => {
  const bare: RunEvent[] = [{ type: "ended", at: 1, status: "failed", error: "invalid" }];
  expect(runError(bare, callTree(bare, "failed"))).toBe("invalid");
  expect(runError([{ type: "ended", at: 1, status: "succeeded" }], [])).toBeUndefined();
  expect(runError(failedAfterEffect, failed)).toBeUndefined();
});
