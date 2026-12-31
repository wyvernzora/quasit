import { expect, test } from "vitest";

import { type CheckEvent, evidenceFor, reduceCheck, unchecked } from "../../../src/draft/edits/evidence.js";

const d41 = { snapshotId: "d41", scope: "task", contextId: "c1" };
const d42 = { ...d41, snapshotId: "d42" };
const began = (requestId: string, target = d42): CheckEvent => ({ type: "began", requestId, target });
const answered = (requestId: string, problems: string[], target = d42): CheckEvent => ({
  type: "answered",
  requestId,
  target,
  problems,
});

const invalid = [began("k1"), answered("k1", ["unreadable"])].reduce(reduceCheck, unchecked);

test("only the answer to the last check clears the problems found", () => {
  const pending = [began("k2", d41), began("k3")].reduce(reduceCheck, invalid);
  expect(evidenceFor(pending, d42)).toEqual({ status: "pending", problems: ["unreadable"] });
  expect(reduceCheck(pending, answered("k2", [], d41))).toBe(pending);
  for (const other of [d41, { ...d42, scope: "all" }, { ...d42, contextId: "c2" }]) {
    expect(reduceCheck(pending, answered("k3", [], other))).toBe(pending);
  }

  const valid = reduceCheck(pending, answered("k3", []));
  expect(evidenceFor(valid, d42)).toEqual({ status: "valid", problems: [] });
  expect(reduceCheck(valid, answered("k3", ["late"]))).toBe(valid);
});

test("an earlier attempt on the same target clears nothing when its answer comes last", () => {
  const pending = [began("k2"), began("k3")].reduce(reduceCheck, invalid);
  expect(reduceCheck(pending, answered("k2", []))).toBe(pending);
  const last = reduceCheck(pending, answered("k3", ["unknown key"]));
  expect(reduceCheck(last, answered("k2", []))).toBe(last);
});

test("what was found of one target says nothing of another, or of values not saved", () => {
  expect(evidenceFor(invalid, undefined)).toEqual({ status: "unchecked", problems: [] });
  for (const other of [d41, { ...d42, scope: "all" }, { ...d42, contextId: "c2" }]) {
    expect(evidenceFor(invalid, other)).toEqual({ status: "unchecked", problems: [] });
    const pending = reduceCheck(invalid, began("k2", other));
    expect(evidenceFor(pending, other)).toEqual({ status: "pending", problems: [] });
    expect(evidenceFor(pending, d42)).toEqual({ status: "unchecked", problems: ["unreadable"] });
  }
  const valid = [began("k2"), answered("k2", [])].reduce(reduceCheck, invalid);
  expect(evidenceFor(valid, { ...d42, snapshotId: "d43" }).status).toBe("unchecked");
});
