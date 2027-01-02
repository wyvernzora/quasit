import { expect, test } from "vitest";

import type { NamedTask } from "../../src/saved/members.js";
import { changesBetween } from "../../src/version/changed-tasks.js";

const task = (versionId: string, source = "one", taskId = "t1") =>
  ({ versionId, source, taskId }) as unknown as NamedTask;
const setOf = (tasks: readonly NamedTask[], cases: readonly string[] = []) => ({
  tasks: new Map(tasks.map(each => [each.taskId, each])),
  cases: cases.map(versionId => ({ caseId: "k1", versionId, taskId: "t1", name: "a" })),
});
const live = setOf([task("1")], ["k1"]);

test.each([
  ["nothing", live, 0],
  ["a text that was typed back", setOf([task("2")], ["k1"]), 0],
  ["a task and its case", setOf([task("2", "two")], ["k2"]), 1],
  ["a case alone", setOf([task("1")]), 1],
  ["a new task beside one that is removed", setOf([task("3", "new", "t2")], ["k1"]), 2],
])("counts the tasks that the draft changes: %s", (_, draft, count) => {
  expect(changesBetween({ value: draft }, { value: live })).toEqual({ value: count });
});

test("tells that the draft could not be read again beside what was read before", () => {
  expect(changesBetween({ value: live, error: "unavailable" }, { value: live })).toEqual({
    ...{ value: 0, error: "unavailable" },
  });
});
