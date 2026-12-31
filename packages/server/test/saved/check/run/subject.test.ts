import { expect, test } from "vitest";

import type { ExplicitScope, SaveCoverage, SaveScope } from "../../../../src/saved/check/queue.js";
import { preparedRun } from "../../../../src/saved/check/run/subject.js";
import type { MemberRows } from "../../../../src/store/saved/validation/membership.js";
import { id } from "../../../support/saved/saving.js";
import { subjectParts } from "../../../support/saved/subjects.js";

function runOf(scope: SaveScope | ExplicitScope) {
  const subject = subjectParts(scope);
  const rows: MemberRows = { ...subject, cases: subject.cases.map(one => ({ ...one, bytes: 1 })) };
  const calls = new Map(subject.tasks.map(task => [task.id, task.calls]));
  return preparedRun(subject, rows, { calls, cases: subject.cases });
}

const saveOf = (coverage: SaveCoverage, draft = 1n) => runOf({ kind: "save", draft, coverage });

test("attempts at one draft share a key whatever they cover, which their subjects tell apart", () => {
  const coverages: SaveCoverage[] = [
    "all",
    { changed: [id("a")], callers: [] },
    { changed: [id("b")], callers: [] },
    { changed: [], callers: [id("a")] },
    { changed: [id("a"), id("b")], callers: [] },
    { changed: [id("a")], callers: [id("b")] },
  ];
  const runs = coverages.map(coverage => saveOf(coverage));
  expect(new Set(runs.map(({ requestKey }) => requestKey)).size).toBe(1);
  expect(new Set(runs.map(({ subjectDigest }) => subjectDigest)).size).toBe(runs.length);
  expect(saveOf("all", 2n).requestKey).not.toBe(runs[0]?.requestKey);
});

test("a review and the test of each task and case have a key of their own", () => {
  const scopes: ExplicitScope[] = [
    { kind: "review" },
    { kind: "test", root: id("a") },
    { kind: "test", root: id("b") },
    { kind: "test", root: id("a"), caseId: "case of a" },
    { kind: "test", root: id("b"), caseId: "case of b" },
  ];
  const runs = scopes.map(runOf);
  expect(new Set(runs.map(({ requestKey }) => requestKey)).size).toBe(scopes.length);
  expect(new Set(runs.map(({ subjectDigest }) => subjectDigest)).size).toBe(scopes.length);
});
