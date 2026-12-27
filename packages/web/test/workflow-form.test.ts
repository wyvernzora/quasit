import { expect, test } from "vitest";

import type { SettingsAnswer, Workflow } from "../src/settings.js";
import { deleteBody, type FormFields, formOf, saveBody, workflowOf } from "../src/workflow-form.js";
import type { Field } from "../src/workflow-schema.js";

const field = (name: string, kind: Field["kind"], optional = true): Field => ({
  name,
  kind,
  options: [],
  optional,
  help: "",
});

const fields: FormFields = {
  input: [field("mode", "text"), field("limit", "number"), field("filters", "json"), field("dryRun", "boolean")],
  settings: [field("leaseSeconds", "number", false), field("queue", "enum")],
};

const poll: Workflow = {
  id: "w1",
  name: "nudge",
  task: "helpdesk/nudge",
  trigger: { source: "helpdesk/claim", every: 7200, with: { leaseSeconds: 600, queue: "support" }, overlap: true },
  input: { mode: "quick", limit: 5, filters: { tag: "vip" } },
  enabled: false,
  folder: "helpdesk",
  owner: "kept",
} as Workflow;

const schedule: Workflow = {
  id: "w2",
  name: "digest",
  task: "reporting/digest",
  trigger: { source: "schedule", with: { cron: "0 7 * * *", timezone: "Europe/Stockholm" } },
  enabled: true,
};

test("a poll reads into the form with its interval's unit, its settings and its fixed input as text", () => {
  expect(formOf(poll, fields)).toEqual({
    name: "nudge",
    folder: "helpdesk",
    task: "helpdesk/nudge",
    kind: "poll",
    source: "helpdesk/claim",
    every: "2",
    unit: "h",
    cron: "",
    zone: "",
    settings: { leaseSeconds: "600", queue: "support" },
    input: { mode: "quick", limit: "5", filters: '{"tag":"vip"}', dryRun: false },
  });
});

test("a poll writes back as it was read, keeping overlap and the fields the form does not show", () => {
  const { workflow, errors } = workflowOf(formOf(poll, fields), fields, poll);
  expect(workflow).toEqual(poll);
  expect(errors).toEqual({});
});

test("a schedule reads and writes its expression and zone, an empty zone left out", () => {
  const form = formOf(schedule, fields);
  expect(form).toMatchObject({ kind: "schedule", cron: "0 7 * * *", zone: "Europe/Stockholm", source: "" });
  expect(form.settings).toEqual({});
  expect(workflowOf(form, fields, schedule).workflow).toEqual(schedule);
  expect(workflowOf({ ...form, zone: "" }, fields, schedule).workflow.trigger).toEqual({
    source: "schedule",
    with: { cron: "0 7 * * *" },
  });
});

test("a poll switched to a schedule drops its interval and settings, but keeps overlap", () => {
  const form = { ...formOf(poll, fields), kind: "schedule" as const, cron: "@hourly" };
  expect(workflowOf(form, fields, poll).workflow.trigger).toEqual({
    source: "schedule",
    with: { cron: "@hourly" },
    overlap: true,
  });
});

test("JSON that does not parse is an error under its path, and empty fields are left out", () => {
  const form = { ...formOf(poll, fields), input: { mode: "", limit: "", filters: "{tag", dryRun: true } };
  const { workflow, errors } = workflowOf(form, fields, poll);
  expect(errors).toEqual({ "input/filters": "Not valid JSON." });
  expect(workflow.input).toEqual({ dryRun: true });
  const settings = { ...form, settings: { leaseSeconds: "", queue: "" } };
  expect(workflowOf(settings, fields, poll).workflow.trigger.with).toBeUndefined();
});

test("a task or source the contracts lack keeps what it had, and loses it when changed", () => {
  const unknown: FormFields = { input: undefined, settings: undefined };
  const form = formOf(poll, unknown);
  expect(form.input).toEqual({});
  expect(workflowOf(form, unknown, poll).workflow).toEqual(poll);
  const moved = workflowOf({ ...form, task: "other", source: "elsewhere" }, unknown, poll).workflow;
  expect(moved.input).toBeUndefined();
  expect(moved.trigger).toEqual({ source: "elsewhere", every: 7200, overlap: true });
});

test("a new workflow has no ID, is on, and has no overlap; unsorted has no folder", () => {
  const form = { ...formOf(schedule, fields), folder: "" };
  const { workflow } = workflowOf(form, fields);
  expect(workflow).toEqual({
    name: "digest",
    task: "reporting/digest",
    enabled: true,
    trigger: { source: "schedule", with: { cron: "0 7 * * *", timezone: "Europe/Stockholm" } },
  });
});

const answer: SettingsAnswer = {
  version: 4,
  settings: { workflows: [poll, schedule], server: { port: 1 } },
  problems: [],
};

test("a save replaces the workflow with its ID or adds a new one, and a delete takes it out", () => {
  const renamed = { ...schedule, name: "digest-2" };
  expect(saveBody(answer, renamed)).toEqual({
    version: 4,
    settings: { workflows: [poll, renamed], server: { port: 1 } },
  });
  const fresh = { name: renamed.name, task: renamed.task, trigger: renamed.trigger, enabled: true };
  expect(saveBody(answer, fresh).settings.workflows).toEqual([poll, schedule, fresh]);
  expect(deleteBody(answer, "w1")).toEqual({ version: 4, settings: { workflows: [schedule], server: { port: 1 } } });
});

test("a required checkbox left unticked writes false, and a workflow moved to unsorted loses its folder", () => {
  const required: FormFields = { input: [field("dryRun", "boolean", false)], settings: [] };
  const form = { ...formOf(poll, required), folder: "" };
  const { workflow } = workflowOf(form, required, poll);
  expect(workflow.input).toEqual({ dryRun: false });
  expect(workflow.folder).toBeUndefined();
  expect("folder" in workflow).toBe(false);
});
