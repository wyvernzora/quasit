import { expect, it } from "vitest";

import { QuasitError } from "@quasit/core";

import { failureLine } from "../../dist/durable/failure-line.js";
import { RecordRefusal } from "../../dist/durable/refusal.js";
import { SafeFailure } from "../../dist/durable/safe-failure.js";

it.each([
  ["an unexpected error", new Error("sentinel"), "evaluation_failed"],
  ["a refused record", new RecordRefusal("record_mismatch", "sentinel"), "record_mismatch"],
  ["a refusal that the library stored", new SafeFailure("record_unreadable"), "record_unreadable"],
])("the line of %s has a code and nothing of its text", (_, error, code) => {
  const line = failureLine("one", error);
  expect(line).toMatchObject({ level: "error", msg: "run not evaluated", runId: "one", code });
  expect(line?.reason).toBeTypeOf("string");
  expect(JSON.stringify(line)).not.toContain("sentinel");
});

it("a failure of the run itself has no line", () => {
  expect(failureLine("one", new QuasitError("tool", "Tool failed"))).toBeUndefined();
});
