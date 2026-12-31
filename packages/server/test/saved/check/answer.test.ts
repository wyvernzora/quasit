import { expect, test } from "vitest";

import { maxFindings, reportIn } from "../../../src/saved/check/answer.js";
import type { ExplicitScope, SaveScope } from "../../../src/saved/check/queue.js";
import { type CheckReport, isClean, taskVerdict } from "../../../src/saved/check/result.js";
import type { Digest } from "../../../src/saved/identity/ids.js";
import { id } from "../../support/saved/saving.js";
import { cleanCase, cleanTask, subjectParts } from "../../support/saved/subjects.js";

const none = { findings: [], omitted: 0 };
const whole: CheckReport = {
  tasks: [cleanTask("a"), cleanTask("b")],
  cases: [cleanCase("a"), cleanCase("b")],
  workspace: none,
};
const finding = { code: "TS2322", message: "This has another type", field: "source", line: 1, column: 2 } as const;
const edge = {
  alias: "send",
  connection: id("c1"),
  tool: "send",
  contract: "0".repeat(64) as Digest,
  basis: "pinned",
} as const;

const read = (report: unknown, scope: SaveScope | ExplicitScope = { kind: "review" }, attemptId = "attempt") =>
  reportIn({ attemptId, report }, subjectParts(scope));

test("a whole report on every member answers a review", () => {
  expect(read(whole)).toEqual(whole);
});

test("a report of another attempt is no answer", () => {
  expect(read(whole, undefined, "earlier")).toBeUndefined();
});

test.each<[string, unknown]>([
  ["nothing", undefined],
  ["a task less", { ...whole, tasks: [cleanTask("a")] }],
  ["a case less", { ...whole, cases: [cleanCase("a")] }],
  ["a task twice", { ...whole, tasks: [...whole.tasks, cleanTask("a")] }],
  ["an unknown task", { ...whole, tasks: [...whole.tasks, cleanTask("c")] }],
  ["an unknown case", { ...whole, cases: [...whole.cases, cleanCase("c")] }],
  ["an unknown dependency", { ...whole, tasks: [{ ...cleanTask("a"), blockedBy: [id("c")] }, cleanTask("b")] }],
  ["a field that no report has", { ...whole, state: "valid" }],
  ["findings left out and none listed", { ...whole, workspace: { findings: [], omitted: 1 } }],
  ["too many findings", { ...whole, workspace: { findings: Array(maxFindings + 1).fill(finding), omitted: 0 } }],
  ["a long message", { ...whole, workspace: { findings: [{ ...finding, message: "m".repeat(513) }], omitted: 0 } }],
])("a report with %s is no answer to a review", (_name, report) => {
  expect(read(report)).toBeUndefined();
});

test("a save is answered by its tasks that the snapshot still has, or by more", () => {
  const coverage = { changed: [id("a"), id("removed")], callers: [] };
  const scope = { kind: "save", draft: 2n, coverage } as const;
  const report = { ...whole, tasks: [cleanTask("a")], cases: [] };
  expect(read(report, scope)).toEqual(report);
  expect(read(whole, scope)).toEqual(whole);
  expect(read({ ...report, tasks: [cleanTask("b")] }, scope)).toBeUndefined();
  expect(read(report, { ...scope, coverage: "all" })).toBeUndefined();
});

test("a test is answered by its root and its case", () => {
  const scope = { kind: "test", root: id("a"), caseId: "case of a" } as const;
  const report = { ...whole, tasks: [cleanTask("a")], cases: [cleanCase("a")] };
  expect(read(report, scope)).toEqual(report);
  expect(read({ ...report, tasks: [cleanTask("b")] }, scope)).toBeUndefined();
  expect(read({ ...report, cases: [] }, scope)).toBeUndefined();
});

test("only a task that was checked whole and has nothing against it is valid", () => {
  const task = cleanTask("a");
  expect(taskVerdict(task)).toBe("valid");
  expect(taskVerdict({ ...task, isLocalComplete: false })).toBe("incomplete");
  expect(taskVerdict({ ...task, unresolved: [edge] })).toBe("incomplete");
  expect(taskVerdict({ ...task, blockedBy: [id("b")], isLocalComplete: false })).toBe("blocked");
  expect(taskVerdict({ ...task, blockedBy: [id("b")], findings: [finding] })).toBe("invalid");
});

test("a report is clean only if no task, case or other part has anything against it", () => {
  const found = { findings: [finding], omitted: 0 };
  expect(isClean(whole)).toBe(true);
  expect(isClean({ ...whole, tasks: [{ ...cleanTask("a"), unresolved: [edge] }, cleanTask("b")] })).toBe(false);
  expect(isClean({ ...whole, cases: [{ ...cleanCase("a"), ...found }, cleanCase("b")] })).toBe(false);
  expect(isClean({ ...whole, workspace: found })).toBe(false);
});
