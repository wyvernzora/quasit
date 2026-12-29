import { expect, test } from "vitest";

import { testRefusal } from "../../src/run/test-refusal.js";
import { answerOf, taskAt } from "../support/fake-tasks.js";

const broken = { path: "tasks/ops/new", message: "tasks/ops/new/task.yaml: Missing manifest" };
const tasks = answerOf([taskAt("tasks/ops/a")], broken);

test("a test starts from a run of a task that loads, and is offered until the tasks are read", () => {
  expect(testRefusal("ops/a", tasks)).toBeUndefined();
  expect(testRefusal("ops/new", undefined)).toBeUndefined();
});

test("no test starts from a run of a task without a test panel, one that does not load or is gone", () => {
  expect(testRefusal("ops/new", tasks)).toBe("This run's task does not load now, so it cannot be tested.");
  expect(testRefusal("ops/old", tasks)).toBe("The workspace has no task named ops/old now, so it cannot be tested.");
});
