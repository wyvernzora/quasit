import { expect, test } from "vitest";

import { maxFindings, maxReportBytes, reportIn, resultIn } from "../../../src/saved/check/answer.js";
import type { ExplicitScope, SaveScope } from "../../../src/saved/check/queue.js";
import { type CheckReport, isClean, isSound, taskVerdict } from "../../../src/saved/check/result.js";
import type { Digest } from "../../../src/saved/identity/ids.js";
import { id } from "../../support/saved/saving.js";
import { type Calls, cleanCase, cleanTask, subjectParts } from "../../support/saved/subjects.js";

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

const reportOn = (...names: readonly string[]) => ({ ...whole, tasks: names.map(cleanTask), cases: [] });

test.each<[string, Calls, readonly string[]]>([
  ["a chain", { a: ["b"], b: ["c"], c: [], d: ["a"] }, ["a", "b", "c"]],
  ["a cycle", { a: ["b"], b: ["c"], c: ["a"], d: [] }, ["a", "b", "c"]],
  ["a call of itself", { a: ["a"], b: [] }, ["a"]],
  ["a task that is gone", { a: ["gone", "b"], b: [], c: [] }, ["a", "b"]],
])("a report has every task that its roots reach over %s", (_name, calls, names) => {
  const [root = ""] = names;
  for (const scope of [
    { kind: "test", root: id(root) },
    { kind: "save", draft: 2n, coverage: { changed: [id(root)], callers: [] } },
  ] as const) {
    const subject = subjectParts(scope, calls);
    const answer = (...reported: readonly string[]) =>
      reportIn({ attemptId: "attempt", report: reportOn(...reported) }, subject);
    expect(answer(...names)).toEqual(reportOn(...names));
    // Each but the root is left out once, and then all but the root are.
    for (const left of names.slice(1)) {
      expect(answer(...names.filter(name => name !== left)), left).toBeUndefined();
    }
    if (names.length > 1) {
      expect(answer(root)).toBeUndefined();
    }
  }
});

test("where the calls of a task are not known a save covers all, and the task is not checked whole", () => {
  const calls = { a: ["b"], b: null, c: [] };
  const unread = { ...cleanTask("b"), isLocalComplete: false };
  const save = subjectParts({ kind: "save", draft: 2n, coverage: { changed: [id("a")], callers: [] } }, calls);
  const reported = { ...whole, tasks: [cleanTask("a"), unread, cleanTask("c")], cases: [] };
  const answer = (report: unknown, subject = save) => reportIn({ attemptId: "attempt", report }, subject);
  expect(answer(reported)).toEqual(reported);
  expect(answer(reportOn("a", "b", "c"))).toBeUndefined();
  expect(answer({ ...reported, tasks: [cleanTask("a"), unread] })).toBeUndefined();
  const tested = { ...reported, tasks: [cleanTask("a"), unread] };
  expect(answer(tested, subjectParts({ kind: "test", root: id("a") }, calls))).toEqual(tested);
});

test("a report that is too large as a whole is no answer", () => {
  const calls = Object.fromEntries(Array.from({ length: 800 }, (_, index) => [`t${String(index)}`, []]));
  const subject = subjectParts({ kind: "save", draft: 2n, coverage: "all" }, calls);
  const report = (message: string) => ({
    ...whole,
    tasks: Object.keys(calls).map(name => ({
      ...cleanTask(name),
      findings: Array(maxFindings).fill({ ...finding, message }),
    })),
    cases: [],
  });
  const large = report("m".repeat(512));
  const small = report("m".repeat(256));
  expect(Buffer.byteLength(JSON.stringify(large))).toBeGreaterThan(maxReportBytes);
  expect(Buffer.byteLength(JSON.stringify(small))).toBeLessThan(maxReportBytes);
  expect(reportIn({ attemptId: "attempt", report: small }, subject)).toBeDefined();
  expect(reportIn({ attemptId: "attempt", report: large }, subject)).toBeUndefined();
});

test("a result is one of its two states, of this attempt", () => {
  const subject = subjectParts({ kind: "review" });
  const checked = { state: "checked", attemptId: "attempt", report: whole };
  const unavailable = { state: "unavailable", attemptId: "attempt", reason: "timeout" };
  expect(resultIn(checked, subject)).toEqual(checked);
  expect(resultIn(unavailable, subject)).toEqual(unavailable);
  for (const other of [
    { ...checked, state: "passed" },
    { ...checked, state: undefined },
    { attemptId: "attempt", report: whole },
    { ...checked, attemptId: "earlier" },
    { ...checked, reason: "timeout" },
    { ...unavailable, attemptId: "earlier" },
    { ...unavailable, reason: "damaged" },
    { ...unavailable, report: whole },
    undefined,
  ]) {
    expect(resultIn(other, subject), JSON.stringify(other)).toBeUndefined();
  }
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

test("a report is sound also where an outside interface is outstanding, and for no other reason", () => {
  const outstanding = { ...cleanTask("a"), unresolved: [edge] };
  const sound = (...tasks: CheckReport["tasks"]) => isSound({ ...whole, tasks });
  expect(sound(outstanding, cleanTask("b"))).toBe(true);
  expect(sound({ ...outstanding, isLocalComplete: false })).toBe(false);
  expect(sound({ ...outstanding, blockedBy: [id("b")] })).toBe(false);
  expect(sound({ ...outstanding, findings: [finding] })).toBe(false);
  const found = { findings: [finding], omitted: 0 };
  expect(isSound({ ...whole, workspace: found })).toBe(false);
  expect(isSound({ ...whole, cases: [{ ...cleanCase("a"), ...found }] })).toBe(false);
});
