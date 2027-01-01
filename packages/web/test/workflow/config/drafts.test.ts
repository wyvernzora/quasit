import { expect, test } from "vitest";

import type { Workflow } from "../../../src/settings/document.js";
import { duplicateForm, newForm, withTask } from "../../../src/workflow/config/drafts.js";
import { formOf, workflowOf } from "../../../src/workflow/config/form.js";

const workflow: Workflow = {
  id: "w1",
  name: "triage",
  task: "helpdesk/triage/triage-ticket",
  trigger: { source: "helpdesk/claim-tickets", every: 60, with: { queue: "vip" }, overlap: true },
  input: { mode: "quick" },
  enabled: false,
  folder: "helpdesk/triage",
};
const none = { input: undefined, settings: undefined };

test("a new workflow is filed where it was opened, starts the task it was opened with, on a daily schedule", () => {
  const form = newForm({ folder: "helpdesk", task: "reporting/post-digest" }, ["a/one"], ["a/claim"]);
  expect(form).toEqual({
    base: {
      name: "post-digest-schedule",
      folder: "helpdesk",
      task: "reporting/post-digest",
      trigger: { source: "schedule", with: { cron: "@daily" } },
      enabled: true,
    },
    name: "post-digest-schedule",
    folder: "helpdesk",
    task: "reporting/post-digest",
    kind: "schedule",
    source: "a/claim",
    every: "60",
    unit: "s",
    cron: "@daily",
    zone: "",
    settings: {},
    input: {},
  });
  expect(newForm({}, ["a/one", "a/two"], [])).toMatchObject({ name: "", folder: "", task: "a/one", source: "" });
});

test("a new workflow writes its defaults, and switched to a poll polls the first source every 60 seconds", () => {
  const form = newForm({ task: "a/one" }, ["a/one"], ["a/claim"]);
  expect(workflowOf(form, none).workflow).toEqual(form.base);
  expect(workflowOf({ ...form, kind: "poll" }, none).workflow).toEqual({
    name: "one-schedule",
    folder: "a",
    task: "a/one",
    trigger: { source: "a/claim", every: 60 },
    enabled: true,
  });
});

test("a duplicate copies all of the workflow but its ID, named after it and on, as a new one", () => {
  const form = duplicateForm(workflow);
  expect(form.name).toBe("triage-copy");
  expect(workflowOf(form, none).workflow).toEqual({
    name: "triage-copy",
    task: workflow.task,
    trigger: { source: "helpdesk/claim-tickets", every: 60, with: { queue: "vip" }, overlap: true },
    input: { mode: "quick" },
    folder: "helpdesk/triage",
    enabled: true,
  });
  expect(workflowOf(form, { input: undefined, settings: undefined }).workflow).toEqual(workflowOf(form, none).workflow);
});

test("the input typed for a task is shown again when that task is chosen again", () => {
  const form = { ...formOf(workflow), input: { mode: "deep" } };
  const other = withTask(form, "helpdesk/other");
  expect(other).toMatchObject({ task: "helpdesk/other", input: {} });
  const back = withTask({ ...other, input: { level: "2" } }, workflow.task);
  expect(back).toMatchObject({ task: workflow.task, input: { mode: "deep" } });
  expect(withTask(back, "helpdesk/other").input).toEqual({ level: "2" });
});
