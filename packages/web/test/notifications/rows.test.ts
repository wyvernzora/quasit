import { expect, test } from "vitest";

import type { RunSummary } from "../../src/api/client.js";
import { problemRow, runRow } from "../../src/notifications/rows.js";
import type { Workflow } from "../../src/settings/document.js";

const midnight = new Date(2026, 11, 27).getTime();
const at = midnight + ((3 * 60 + 12) * 60 + 11) * 1000;
const run: RunSummary = {
  runId: "7f3a9c2e-1d4b-4c8e-9a10-2b3c4d5e6f70",
  task: "helpdesk/triage/triage-ticket",
  startedAt: at,
  status: "failed",
  origin: "trigger",
  workflow: { id: "w-1", name: "triage-new-tickets" },
};

test("a failed run's row names the run and the task as the runs screens do, and when as the runs table", () => {
  expect(runRow(run, "triage: tool", midnight + 9 * 3_600_000)).toEqual({
    key: "run " + run.runId,
    problem: false,
    kind: "Failed run",
    subject: "7f3a9c2e of triage-ticket",
    detail: "triage: tool",
    when: "triage-new-tickets, Today 03:12:11",
    open: { text: "Open run 7f3a9c2e", href: "#runs/7f3a9c2e-1d4b-4c8e-9a10-2b3c4d5e6f70" },
  });
  const byHand: RunSummary = { runId: run.runId, task: run.task, startedAt: at, status: "failed", origin: "request" };
  expect(runRow(byHand, "", midnight + 9 * 3_600_000).when).toBe("Today 03:12:11");
});

const workflows: Workflow[] = [
  { id: "w-1", name: "triage-new-tickets", task: "t", trigger: { source: "s" }, enabled: true },
  { id: "w/2", name: "constructor", task: "t", trigger: { source: "s" }, enabled: true },
];
const row = (path: string) => problemRow({ path, code: "c", message: "The server's words." }, 3, workflows);

test("a connection's problem names the connection and opens it", () => {
  expect(row("/settings/connections/surveymonkey/auth/secret")).toEqual({
    key: "problem 3",
    problem: true,
    kind: "Problem: connection",
    subject: "surveymonkey",
    detail: "The server's words.",
    when: "Now",
    open: { text: "Open surveymonkey", href: "#connections/surveymonkey" },
  });
  expect(row("/settings/connections/__proto__").open).toEqual({
    text: "Open __proto__",
    href: "#connections/__proto__",
  });
  expect(row("/settings/connections/a b#c").open).toEqual({ text: "Open a b#c", href: "#connections/a%20b%23c" });
  const unnamed = row("/settings/connections/");
  expect(unnamed).toMatchObject({ kind: "Problem: connection", subject: "—" });
  expect(unnamed.open).toBeUndefined();
});

test("a workflow's problem names the workflow at its index of the same answer and opens its Configuration", () => {
  expect(row("/settings/workflows/1/trigger/source")).toMatchObject({
    kind: "Problem: workflow",
    subject: "constructor",
    open: { text: "Open constructor", href: "#workflows/w%2F2/config" },
  });
  expect(row("/settings/workflows/0")).toMatchObject({ subject: "triage-new-tickets" });
});

test("a workflow index past the list, or no index, names no workflow and opens nothing", () => {
  for (const path of ["/settings/workflows/2/task", "/settings/workflows/x", "/settings/workflows/10"]) {
    const past = row(path);
    expect(past).toMatchObject({ kind: "Problem: workflow", subject: "—" });
    expect(past.open).toBeUndefined();
  }
});

test("the failure task, the workspace and anything else are named as such", () => {
  expect(row("/settings/server/onFailure")).toMatchObject({
    kind: "Problem: failure task",
    subject: "Task told about failures",
    open: { text: "Open Settings", href: "#settings" },
  });
  expect(row("/workspace")).toMatchObject({ kind: "Problem: workspace", subject: "The workspace" });
  expect(row("/workspace").open).toBeUndefined();
  for (const path of ["/settings/server/limits", "/settings/server/onFailureX", "/workspaces", "/"]) {
    expect(row(path)).toMatchObject({ kind: "Problem: server", subject: "—" });
    expect(row(path).open).toBeUndefined();
  }
});
