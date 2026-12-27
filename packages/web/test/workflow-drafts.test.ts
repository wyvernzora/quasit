import { expect, test } from "vitest";

import type { Workflow } from "../src/settings.js";
import { createdText, duplicateForm, nameError, newForm, savedText, triggerHelp } from "../src/workflow-drafts.js";
import { workflowOf } from "../src/workflow-form.js";

const workflow: Workflow = {
  id: "w1",
  name: "triage",
  task: "helpdesk/triage/triage-ticket",
  trigger: { source: "helpdesk/claim-tickets", every: 60, overlap: true },
  enabled: false,
  folder: "helpdesk/triage",
};
const none = { input: [], settings: [] };

test("a new workflow is filed where it was opened, starts the task it was opened with, on a daily schedule", () => {
  expect(newForm({ folder: "helpdesk", task: "reporting/post-digest" }, ["a/one"], ["a/claim"])).toEqual({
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

test("a duplicate is named after the workflow and saves as a new one, on and without overlap", () => {
  const form = duplicateForm(workflow, none);
  expect(form.name).toBe("triage-copy");
  expect(workflowOf(form, none).workflow).toEqual({
    name: "triage-copy",
    task: workflow.task,
    trigger: { source: "helpdesk/claim-tickets", every: 60 },
    folder: "helpdesk/triage",
    enabled: true,
  });
});

test("the browser refuses only an empty name and one with white space at either end", () => {
  expect(nameError("")).toBe("Give the workflow a name.");
  expect(nameError(" triage")).toBe("A name can't start or end with a space.");
  expect(nameError("triage\t")).toBe("A name can't start or end with a space.");
  expect(nameError("Triage new tickets!")).toBeUndefined();
});

test("the trigger's sentence says what a poll or a schedule starts", () => {
  const form = duplicateForm(workflow, none);
  expect(triggerHelp(form)).toBe("Polls claim-tickets every 60 s and starts triage-ticket each time it returns items.");
  expect(triggerHelp({ ...form, every: "2", unit: "min" })).toBe(
    "Polls claim-tickets every 2 min and starts triage-ticket each time it returns items.",
  );
  expect(triggerHelp({ ...form, kind: "schedule" })).toBe("Starts triage-ticket at the times the expression names.");
});

test("the toasts after a save and a create", () => {
  expect(savedText(workflow)).toBe(
    "Saved triage. It now polls claim-tickets every 60 s, in folder helpdesk/triage. Applied at once; nothing to publish.",
  );
  const unsorted = {
    name: "triage",
    task: workflow.task,
    enabled: true,
    trigger: { source: "schedule", with: { cron: "@daily" } },
  };
  expect(savedText(unsorted)).toBe(
    "Saved triage. It now runs on the schedule @daily, UTC. Applied at once; nothing to publish.",
  );
  expect(createdText("triage")).toBe("Created triage. It is on. Nothing to publish.");
});
