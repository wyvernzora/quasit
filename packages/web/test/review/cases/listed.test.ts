import { expect, test } from "vitest";

import { anyFails, changedTasksCases, runnable } from "../../../src/review/cases/listed.js";
import { reviewCase } from "../../support/review-cases.js";
import { answerOf, taskAt } from "../../support/fake-tasks.js";

const triage = "tasks/helpdesk/triage";
const route = "tasks/helpdesk/route";
const deployed = answerOf([triage, triage + "/notes", route].map(taskAt));
const published = {
  [triage + "/task.yaml"]: "",
  [triage + "/task.ts"]: "",
  [triage + "/cases/refund.json"]: "{}",
  [triage + "/cases/bug.json"]: "{}",
  [triage + "/notes/task.yaml"]: "",
  [triage + "/notes/cases/note.json"]: "{}",
  [route + "/task.yaml"]: "",
  [route + "/cases/late.json"]: "{}",
};
/** The paths listed for a draft that holds `draft`. */
const listed = (draft: Record<string, string | null>) =>
  changedTasksCases({
    published,
    draft: new Map(Object.entries(draft)),
    tasks: { data: deployed, published: deployed },
  }).map(({ path }) => path);

test("the cases of every task with a changed file are listed in the order of their paths, no other task's", () => {
  expect(listed({ [triage + "/task.ts"]: "2" })).toEqual([triage + "/cases/bug.json", triage + "/cases/refund.json"]);
  expect(listed({ [triage + "/notes/task.ts"]: "2", [route + "/prompt.md"]: "2" })).toEqual([
    route + "/cases/late.json",
    triage + "/notes/cases/note.json",
  ]);
  expect(listed({ "tasks/helpdesk/readme.md": "2" })).toEqual([]);
});

test("a case the draft adds is listed, also of a task it adds, and one it deletes is not", () => {
  expect(listed({ [triage + "/cases/added.json"]: "{}", [triage + "/cases/bug.json"]: null })).toEqual([
    triage + "/cases/added.json",
    triage + "/cases/refund.json",
  ]);
  expect(listed({ "tasks/new/task.yaml": "", "tasks/new/cases/first.json": "{}" })).toEqual([
    "tasks/new/cases/first.json",
  ]);
});

test("a task the draft deletes has no cases, though it leaves their files", () => {
  expect(listed({ [route + "/task.yaml"]: null })).toEqual([]);
});

test("only a case that parses can run, and a failure alone is warned of", () => {
  const passed = reviewCase("a", { status: "passed" });
  const failed = reviewCase("b", { status: "failed", got: { output: {} } });
  const running = reviewCase("c", { status: "running" });
  const broken = reviewCase("d", { status: "not run" }, "{");
  expect(runnable([passed, broken])).toEqual([passed]);
  expect(anyFails([passed, running, broken])).toBe(false);
  expect(anyFails([passed, failed])).toBe(true);
});
