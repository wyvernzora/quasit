import { expect, test } from "vitest";

import { subjectOf } from "../../../src/saved/check/subject.js";
import { id, version } from "../../support/saved/saving.js";
import { subjectParts } from "../../support/saved/subjects.js";

const review = subjectParts({ kind: "review" });

test("a subject keeps the members it was made with", () => {
  const tasks = [...review.tasks];
  const subject = subjectOf({ ...review, tasks });
  tasks.pop();
  expect(subject).toEqual(review);
});

test("members that are not those of the stored snapshot make no subject", () => {
  const [first, ...rest] = review.tasks;
  const changed = first && { ...first, version: version("a-v2") };
  expect(() => subjectOf({ ...review, tasks: changed ? [changed, ...rest] : [] })).toThrow("not those of the snapshot");
  expect(() => subjectOf({ ...review, cases: [] })).toThrow("not those of the snapshot");
});

test("a test has to be of a task in the snapshot and of a case of that task", () => {
  const own = subjectParts({ kind: "test", root: id("a"), caseId: "case of a" });
  expect(subjectOf(own)).toEqual(own);
  expect(() => subjectOf(subjectParts({ kind: "test", root: id("gone") }))).toThrow("task to test");
  expect(() => subjectOf(subjectParts({ kind: "test", root: id("a"), caseId: "case of b" }))).toThrow("case to test");
  expect(() => subjectOf(subjectParts({ kind: "test", root: id("a"), caseId: "gone" }))).toThrow("case to test");
});
