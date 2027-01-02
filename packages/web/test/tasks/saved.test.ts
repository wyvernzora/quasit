import { expect, test } from "vitest";

import { draftMarks } from "../../src/tasks/saved.js";
import { savedTask } from "../support/saved-draft.js";

test("the list marks what differs from what is live, and nothing while that is not read", () => {
  const tasks = new Map(["t1", "t2"].map(taskId => [taskId, savedTask({ taskId })]));
  const live = new Map([["t1", savedTask({ versionId: "t1-0" })]]);
  expect([...(draftMarks(tasks, live) ?? [])]).toEqual([
    ["t1", "Changed in draft"],
    ["t2", "In draft"],
  ]);
  expect([draftMarks(tasks, tasks), draftMarks(tasks, undefined)]).toEqual([undefined, undefined]);
});
