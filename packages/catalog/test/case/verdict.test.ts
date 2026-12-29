import { expect, test } from "vitest";

import { caseVerdict, type EndedRun } from "@quasit/catalog/case";

const started = (invocationId: string, name: string) => ({ type: "started", invocationId, name });
const root = started("root", "a/b");

/** A run that succeeded with `output`, after a call that gave another. */
const succeeded = (output?: Record<string, unknown>): EndedRun => ({
  run: { status: "succeeded" },
  events: [
    root,
    started("c", "crm/get"),
    { type: "finished", invocationId: "c", status: "succeeded", output: { value: { other: 1 } } },
    { type: "finished", invocationId: "root", status: "succeeded", ...(output && { output: { value: output } }) },
    { type: "ended", status: "succeeded" },
  ],
});

test("a run passes when its root output equals what the case expects, whatever the order of the keys", () => {
  const verdict = caseVerdict({ expect: { a: [{ b: 1, c: -0 }], d: 2 } }, succeeded({ d: 2, a: [{ c: 0, b: 1 }] }));
  expect(verdict).toEqual({ status: "passed" });
});

test("a case that expects nothing passes with any output", () => {
  expect(caseVerdict({}, succeeded())).toEqual({ status: "passed" });
});

test("a run with another root output fails with what it gave, or none when the trace records none", () => {
  expect(caseVerdict({ expect: { a: [1, 2] } }, succeeded({ a: [2, 1] }))).toEqual({
    status: "failed",
    got: { output: { a: [2, 1] } },
  });
  expect(caseVerdict({ expect: {} }, succeeded())).toEqual({ status: "failed", got: { output: undefined } });
});

test("a run that failed fails even a case that expects nothing, with its code and the first call that failed", () => {
  const events = [
    root,
    started("c", "crm/get"),
    started("d", "crm/put"),
    { type: "finished", invocationId: "d", status: "failed", error: "tool" },
    { type: "finished", invocationId: "c", status: "failed", error: "timeout" },
    { type: "finished", invocationId: "root", status: "failed", error: "task" },
    { type: "ended", status: "failed", error: "task" },
  ];
  expect(caseVerdict({}, { run: { status: "failed" }, events })).toEqual({
    status: "failed",
    got: { error: "task", target: "crm/put" },
  });
});

test("a failed run without a code gives its status, and no target when only its root failed", () => {
  const events = [root, { type: "finished", invocationId: "root", status: "failed" }];
  expect(caseVerdict({}, { run: { status: "cancelled" }, events })).toEqual({
    status: "failed",
    got: { error: "cancelled", target: undefined },
  });
});
