import { expect, test } from "vitest";

import { savedCases } from "../../src/cases/list.js";
import { answerOf, taskAt } from "../support/fake-tasks.js";

const directory = "tasks/helpdesk/triage";
const deployed = answerOf([directory, directory + "/notes"].map(taskAt));
const published = {
  [directory + "/task.yaml"]: "y",
  [directory + "/task.ts"]: "t",
  // Outside cases/, though it would read as a case file with that many characters cut off.
  [directory + "/sample1.json"]: "{}",
  [directory + "/cases/refund.json"]: '{"name":"Sends a refund to billing","input":{"id":1}}',
  [directory + "/cases/bug.json"]: '{"input":{"id":2}}',
  [directory + "/cases/broken.json"]: '{"inputs":{}}',
  [directory + "/notes/task.yaml"]: "n",
  [directory + "/notes/cases/other.json"]: "{}",
};
const casesWith = (draft: Record<string, string | null> = {}) =>
  savedCases(directory, {
    published,
    draft: new Map(Object.entries(draft)),
    tasks: { data: deployed, published: deployed },
  });

test("a task's cases are listed by file name, each by the name it carries or its file's, without another task's", () => {
  expect(casesWith().map(({ file, name }) => ({ file, name }))).toEqual([
    { file: "broken.json", name: "broken" },
    { file: "bug.json", name: "bug" },
    { file: "refund.json", name: "Sends a refund to billing" },
  ]);
});

test("a case that parses is given whole, and one that does not with the rule's message", () => {
  const [broken, bug] = casesWith();
  expect(broken?.parsed).toEqual({ fault: 'Unknown member "inputs"' });
  expect(bug).toEqual({
    task: "helpdesk/triage",
    path: "tasks/helpdesk/triage/cases/bug.json",
    file: "bug.json",
    name: "bug",
    text: '{"input":{"id":2}}',
    parsed: { case: { input: { id: 2 }, live: [], answers: {} } },
  });
});

test("the draft adds, changes and deletes cases", () => {
  const listed = casesWith({
    [directory + "/cases/added.json"]: "{}",
    [directory + "/cases/bug.json"]: '{"name":"A bug"}',
    [directory + "/cases/refund.json"]: null,
    [directory + "/task.ts"]: "t2",
  });
  expect(listed.map(({ file, name }) => ({ file, name }))).toEqual([
    { file: "added.json", name: "added" },
    { file: "broken.json", name: "broken" },
    { file: "bug.json", name: "A bug" },
  ]);
});
