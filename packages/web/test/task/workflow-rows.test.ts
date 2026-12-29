import { expect, test } from "vitest";

import type { SettingsAnswer, Workflow } from "../../src/settings/document.js";
import type { Starter } from "../../src/tasks/entries.js";
import { noWorkflowNote, taskWorkflowRows } from "../../src/task/workflow-rows.js";
import { settingsOf } from "../support/settings.js";

const workflow = (id: string, task: string, source = "schedule"): Workflow => ({
  id,
  name: id,
  task,
  trigger: { source },
  enabled: true,
});

const answer: SettingsAnswer = {
  version: 1,
  settings: settingsOf({
    workflows: [
      workflow("w0", "support/route"),
      workflow("w1", "support/other", "support/route"),
      workflow("w2", "support/route", "support/claim"),
      workflow("w3", "support/route", "support/route"),
      { ...workflow("w4", "support/route"), enabled: false },
    ],
  }),
  problems: [{ path: "/settings/workflows/2/trigger", code: "invalid", message: "bad" }],
};

test("the tab lists, and counts, the workflows that start the task, off or polling it too, each with its problem", () => {
  const rows = taskWorkflowRows(answer, "support/route");
  expect(rows?.map(row => row.workflow.id)).toEqual(["w0", "w2", "w3", "w4"]);
  expect(rows?.map(row => row.problem?.message)).toEqual([undefined, "bad", undefined, undefined]);
  expect(rows).toHaveLength(4);
});

test("a workflow that only polls the task does not start it", () => {
  expect(taskWorkflowRows(answer, "support/claim")).toEqual([]);
});

test("nothing is counted until the settings are read", () => {
  expect(taskWorkflowRows(undefined, "support/route")).toBeUndefined();
});

const poller = (name: string): Starter => ({ workflow: { ...workflow(name, "support/other"), name }, status: "on" });
const uses = (callers: string[], pollers: Starter[] = [], told = false) => ({ callers, pollers, told });
const note = (text: string) => ({ title: "No workflow starts route", text });

test("with no workflow, the tab names every use of the task, or says nothing uses it", () => {
  expect(noWorkflowNote("support/route", uses(["support/triage", "intake"]))).toEqual(
    note("It is called by triage, intake."),
  );
  expect(noWorkflowNote("support/route", uses(["support/triage"]))).toEqual(note("It is called by triage."));
  expect(noWorkflowNote("support/route", uses([], [poller("claim-new")]))).toEqual(note("It is polled by claim-new."));
  expect(noWorkflowNote("route", uses([], [], true))).toEqual(note("It is told about failures."));
  expect(noWorkflowNote("route", uses(["support/triage"], [poller("claim-new"), poller("nightly")]))).toEqual(
    note("It is called by triage. It is polled by claim-new, nightly."),
  );
  expect(noWorkflowNote("route", uses([]))).toEqual(note("Nothing uses it yet."));
});
