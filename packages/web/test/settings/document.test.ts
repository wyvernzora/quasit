import { expect, test } from "vitest";

import { workflowProblem } from "../../src/settings/document.js";

test("a workflow's problem is the one under its index", () => {
  const problems = [
    { path: "/settings/workflows/10/input", code: "input_refused", message: "refused" },
    { path: "/settings/workflows/1/task", code: "unknown_task", message: "Unknown task at /settings/workflows/1/task" },
    { path: "/settings/connections/api/auth/secret", code: "secret_missing", message: "missing" },
    { path: "/settings/server/onFailure", code: "unknown_task", message: "unknown" },
  ];
  expect(workflowProblem(problems, 1)?.code).toBe("unknown_task");
  expect(workflowProblem(problems, 10)?.message).toBe("refused");
  expect(workflowProblem(problems, 0)).toBeUndefined();
});
