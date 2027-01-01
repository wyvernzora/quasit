import { expect, test } from "vitest";

import type { SavedCheckReport } from "@quasit/api/internal";

import { changedRows } from "../../src/review/changed-tasks.js";
import { blockerLines } from "../../src/review/check-words.js";
import { viewOf } from "../support/review-server.js";

const names = {
  task: (id: string) => new Map([["t1", "route"]]).get(id) ?? id,
  case: () => "refund of route",
  workflow: String,
  connection: String,
};
const none = { findings: [], omittedFindings: 0 };
const task = (taskId: string, given: Partial<SavedCheckReport["tasks"][number]>) => ({
  ...{ taskId, verdict: "blocked" as const, isLocalComplete: true, blockedBy: [], unresolved: [], ...none },
  ...given,
});
const linesOf = (report: Partial<SavedCheckReport>) =>
  blockerLines(
    { state: "unfinished", view: viewOf(), report: { tasks: [], cases: [], workspace: none, ...report } },
    names,
  );

test("names the case of a finding, the field and which fixture", () => {
  const findings = [
    { code: "schema_mismatch", message: "This is not what the task gives", field: "expectedOutputText" },
    { code: "broken_target", message: "What this answers for is not there", field: "fixtures", fixture: 1 },
  ];
  expect(linesOf({ cases: [{ caseId: "9f1c", findings, omittedFindings: 0 }] })).toEqual([
    "Error: case refund of route, expected output This is not what the task gives",
    "Error: case refund of route, fixture 2 What this answers for is not there",
  ]);
});

test("names the tools that could not be asked for beside the findings of another task", () => {
  const unresolved = [{ alias: "send", connectionId: "mail", tool: "send", contract: "0", basis: "pinned" as const }];
  const findings = [{ code: "syntax", message: "This does not parse", field: "source", line: 3 }];
  expect(linesOf({ tasks: [task("t1", { unresolved }), task("t2", { verdict: "invalid", findings })] })).toEqual([
    "Error: t2, code:3 This does not parse",
    "mail/send in route could not be asked for, and has to be accepted once the rest is right",
  ]);
});

test("lists the changed tasks by their names", () => {
  const added = (taskId: string, name: string) => ({
    ...{ taskId, before: null, after: { versionId: "1", name }, fields: [] },
  });
  const byId = { ...names, task: (id: string) => ({ t1: "route", t2: "digest" })[id] ?? id };
  const rows = changedRows({ tasks: [added("t1", "route"), added("t2", "digest")], cases: [] }, byId);
  expect(rows.map(({ name }) => name)).toEqual(["digest", "route"]);
});
