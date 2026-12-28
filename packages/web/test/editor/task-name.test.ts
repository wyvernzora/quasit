import { expect, test } from "vitest";

import { taskOf } from "../../src/editor/task-name.js";

test("a file's task is named by its directory under tasks/", () => {
  expect(taskOf("tasks/support/triage/task.ts", {})).toBe("support/triage");
  expect(taskOf("workflows/daily/task.yaml", {})).toBeUndefined();
  expect(taskOf("other/x/task.ts", {})).toBeUndefined();
});

test("a name the manifest gives on a line of its own is the task's name", () => {
  const files = { "tasks/support/triage/task.yaml": "description: Triage\nname: 'support/sort'  # renamed\n" };
  expect(taskOf("tasks/support/triage/task.ts", files)).toBe("support/sort");
});

test("a case file's task is the one whose directory holds its cases/, not cases/ itself", () => {
  const files = { "tasks/echo/task.yaml": "name: echo-renamed\n" };
  expect(taskOf("tasks/echo/cases/one.json", files)).toBe("echo-renamed");
  expect(taskOf("tasks/support/triage/cases/one.json", {})).toBe("support/triage");
  // A task named ns/cases keeps its own files under cases/.
  expect(taskOf("tasks/ns/cases/task.ts", {})).toBe("ns/cases");
});
