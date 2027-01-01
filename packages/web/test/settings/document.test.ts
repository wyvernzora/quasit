import { expect, test } from "vitest";

import { type SettingsAnswer, switchBody, workflowProblem } from "../../src/settings/document.js";

test("a switch sends back the document read, with only that workflow's enabled changed", () => {
  // Key order, a field this page does not know, connections and server settings all go back as read.
  const document = (second: boolean) =>
    `{"workflows":[{"id":"w-1","name":"a","task":"t","trigger":{"source":"s","every":1},"enabled":true,"later":{"x":1}},` +
    `{"name":"b","id":"w-2","enabled":${String(second)},"task":"t","trigger":{"source":"schedule"},"input":{"m":"q"}}],` +
    `"connections":{"api":{"driver":"http"}},"server":{"captureConversation":true},"extra":[1]}`;
  const problems = `[{"path":"/settings/connections/api/auth","code":"c","message":"m"}]`;
  const answer = JSON.parse(`{"version":7,"settings":${document(false)},"problems":${problems}}`) as SettingsAnswer;
  expect(JSON.stringify(switchBody(answer, "w-2", true))).toBe(`{"version":7,"settings":${document(true)}}`);
  expect(JSON.stringify(switchBody(answer, "w-2", false))).toBe(`{"version":7,"settings":${document(false)}}`);
});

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
