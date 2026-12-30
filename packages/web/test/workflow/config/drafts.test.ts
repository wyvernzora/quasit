import { expect, test } from "vitest";

import type { Workflow } from "../../../src/settings/document.js";
import {
  createdText,
  duplicateForm,
  filedIn,
  missingCopy,
  nameError,
  newForm,
  openedKey,
  savedText,
  triggerHelp,
  withTask,
} from "../../../src/workflow/config/drafts.js";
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

test("a new workflow opened for a task without a folder is filed in the task's set, unsorted for a task in none", () => {
  const folder = (opened: Parameters<typeof newForm>[0]) => newForm(opened, ["a/one"], []).folder;
  expect(folder({ task: "helpdesk/rules/match" })).toBe("helpdesk/rules");
  expect(folder({ task: "heartbeat" })).toBe("");
  expect(folder({ folder: "", task: "helpdesk/match" })).toBe("");
  expect(folder({})).toBe("");
  expect(filedIn({ task: "helpdesk/rules/match" })).toBe("helpdesk/rules");
});

test("the folder made from a task's set has the first eight parts at most, and one given is kept", () => {
  expect(filedIn({ task: "a/b/c/d/e/f/g/h/task" })).toBe("a/b/c/d/e/f/g/h");
  expect(newForm({ task: "a/b/c/d/e/f/g/h/i/j/task" }, [], []).folder).toBe("a/b/c/d/e/f/g/h");
  expect(filedIn({ folder: "a/b/c/d/e/f/g/h/i", task: "ops/task" })).toBe("a/b/c/d/e/f/g/h/i");
});

test("the page of a new workflow is another one for each address, an empty folder's not that without one", () => {
  const task = "helpdesk/match";
  const opened = [{}, { folder: "" }, { task }, { folder: "", task }, { folder: "a", task }, { copy: "a" }];
  expect(new Set(opened.map(openedKey)).size).toBe(opened.length);
  expect(openedKey({ folder: "a", task })).toBe(openedKey({ task, folder: "a" }));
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

test("the browser refuses only an empty name and one with white space at either end", () => {
  expect(nameError("")).toBe("Give the workflow a name.");
  expect(nameError(" triage")).toBe("A name can't start or end with a space.");
  expect(nameError("triage\t")).toBe("A name can't start or end with a space.");
  expect(nameError("Triage new tickets!")).toBeUndefined();
});

test("the trigger's sentence says what a poll or a schedule starts", () => {
  const form = duplicateForm(workflow);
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

test("a copy of a workflow the settings do not hold says so, once the settings are read", () => {
  expect(missingCopy("gone", [workflow])).toBe("There is no workflow gone to copy, so this form starts a new one.");
  expect(missingCopy("w1", [workflow])).toBeUndefined();
  expect(missingCopy("gone", undefined)).toBeUndefined();
  expect(missingCopy(undefined, [workflow])).toBeUndefined();
});

test("the input typed for a task is shown again when that task is chosen again", () => {
  const form = { ...formOf(workflow), input: { mode: "deep" } };
  const other = withTask(form, "helpdesk/other");
  expect(other).toMatchObject({ task: "helpdesk/other", input: {} });
  const back = withTask({ ...other, input: { level: "2" } }, workflow.task);
  expect(back).toMatchObject({ task: workflow.task, input: { mode: "deep" } });
  expect(withTask(back, "helpdesk/other").input).toEqual({ level: "2" });
});
