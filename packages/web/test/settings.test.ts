import { expect, test } from "vitest";

import {
  otherProblems,
  rowStatus,
  type SettingsAnswer,
  switchBody,
  triggerText,
  type Workflow,
  workflowProblem,
} from "../src/settings.js";

const workflow = (extra: Partial<Workflow> = {}): Workflow => ({
  id: "w-1",
  name: "tickets",
  task: "support/sweep",
  trigger: { source: "support/claim", every: 60 },
  enabled: true,
  ...extra,
});

test("a trigger reads as its cron expression and zone, or as the source it polls and how often", () => {
  expect(triggerText({ source: "support/claim", every: 3600, with: { leaseSeconds: 600 } })).toBe(
    "polls support/claim every 3600 s",
  );
  expect(triggerText({ source: "schedule", with: { cron: "0 * * * *" } })).toBe("0 * * * *");
  expect(triggerText({ source: "schedule", with: { cron: "0 9 * * MON", timezone: "Europe/Stockholm" } })).toBe(
    "0 9 * * MON (Europe/Stockholm)",
  );
  // A disabled workflow is checked for its shape only, so its trigger can lack what running it would need.
  expect(triggerText({ source: "support/claim" })).toBe("polls support/claim");
  expect(triggerText({ source: "schedule" })).toBe("schedule");
  expect(triggerText({ source: "schedule", with: { cron: "" } })).toBe("schedule");
});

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

test("a workflow's problem is the one under its index, and the others are listed apart", () => {
  const problems = [
    { path: "/settings/workflows/10/input", code: "input_refused", message: "refused" },
    { path: "/settings/workflows/1/task", code: "unknown_task", message: "Unknown task at /settings/workflows/1/task" },
    { path: "/settings/connections/api/auth/secret", code: "secret_missing", message: "missing" },
    { path: "/settings/server/onFailure", code: "unknown_task", message: "unknown" },
  ];
  expect(workflowProblem(problems, 1)?.code).toBe("unknown_task");
  expect(workflowProblem(problems, 10)?.message).toBe("refused");
  expect(workflowProblem(problems, 0)).toBeUndefined();
  expect(otherProblems(problems).map(problem => problem.path)).toEqual([
    "/settings/connections/api/auth/secret",
    "/settings/server/onFailure",
  ]);
});

test("a workflow switched on with a problem reads as broken, not as off", () => {
  const problem = { path: "/settings/workflows/0/task", code: "unknown_task", message: "Unknown task" };
  expect(rowStatus(workflow(), undefined)).toBe("on");
  expect(rowStatus(workflow(), problem)).toBe("broken");
  expect(rowStatus(workflow({ enabled: false }), undefined)).toBe("off");
  expect(rowStatus(workflow({ enabled: false }), problem)).toBe("off");
});
