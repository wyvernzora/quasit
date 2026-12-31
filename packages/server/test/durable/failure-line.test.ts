import { expect, it } from "vitest";

import { QuasitError } from "@quasit/core";

import { failureLine, preparationLine } from "../../dist/durable/failure-line.js";
import { RunInterrupted } from "../../dist/durable/interruption/veto.js";
import { RecordRefusal } from "../../dist/durable/refusal.js";
import { SafeFailure, safeFailure } from "../../dist/durable/safe-failure.js";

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

it("the line of an interrupted run says where, and what is stored of its failure is the code alone", () => {
  const failure = new RunInterrupted({ reason: "timeout", position: 3, path: "0/0/1", count: 2 });
  const where = { runId: "one", reason: "timeout", position: 3, count: 2 };
  const line = { level: "warn", msg: "run interrupted", code: "run_interrupted", ...where };
  expect(failureLine("one", failure)).toEqual(line);
  const stored = safeFailure(failure);
  expect(stored.code).toBe("run_interrupted");
  expect(Object.keys(stored).sort()).toEqual(["code", "name"]);
});

it("a failure of the run itself has no line", () => {
  expect(failureLine("one", new QuasitError("tool", "Tool failed"))).toBeUndefined();
});

it.each([
  ["a failure of its own", new QuasitError("unavailable", "sentinel", { cause: new Error("sentinel") }), "unavailable"],
  ["a refused record", new RecordRefusal("record_invalid", "sentinel"), "record_invalid"],
  ["an unexpected error", new Error("sentinel"), "internal"],
])("a run that could not be put together has a line of fixed text for %s", (_, error, code) => {
  const line = { level: "error", msg: "run not evaluated", runId: "one", phase: "preparation", code };
  expect(preparationLine("one", error)).toEqual(line);
});
