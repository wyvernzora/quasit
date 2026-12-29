import { expect, test } from "vitest";

import { own } from "../../../src/schema-form/values.js";
import { fieldsOf } from "../../../src/schema-form/fields.js";
import type { SettingsAnswer, Workflow } from "../../../src/settings/document.js";
import { deleteBody, type FormFields, formOf, saveBody, workflowOf } from "../../../src/workflow/config/form.js";
import { settingsOf } from "../../support/settings.js";

/** The task's input schema, and its source's settings schema, of most workflows here. */
const inputSchema = {
  type: "object",
  properties: {
    items: { type: "array" },
    mode: { type: "string" },
    retries: { type: "integer" },
    dryRun: { type: "boolean" },
    priority: { enum: [1, 2, 3] },
    choice: { enum: [1, "1", null] },
    filters: { type: "object" },
    note: {},
    level: { const: "strict" },
    limit: { type: ["integer", "null"] },
  },
  required: ["items", "mode"],
  additionalProperties: false,
};
const settingsSchema = {
  type: "object",
  properties: { leaseSeconds: { type: "number" }, queue: { type: "string", enum: ["support", "billing"] } },
  required: ["leaseSeconds"],
  additionalProperties: false,
};

const fieldsFor = (
  workflow: Workflow,
  input: unknown = inputSchema,
  settings: unknown = settingsSchema,
): FormFields => ({
  input: fieldsOf(input, workflow.input, ["items"]),
  settings: workflow.trigger.source === "schedule" ? [] : fieldsOf(settings, workflow.trigger.with),
});

/** The workflow the form writes when nothing in it is edited. */
const untouched = (workflow: Workflow, fields = fieldsFor(workflow)) => workflowOf(formOf(workflow), fields);

const poll = {
  id: "w1",
  name: "nudge",
  task: "helpdesk/nudge",
  trigger: { source: "helpdesk/claim", every: 7200, with: { leaseSeconds: 600, queue: "support" }, overlap: true },
  input: { mode: "quick", retries: 5, filters: { tag: "vip" } },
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

const scalars: Workflow = {
  ...schedule,
  input: { mode: "", dryRun: false, priority: 2, choice: null, level: "strict", note: 3, limit: null },
};

test("a workflow saved without an edit is written back exactly as stored", () => {
  for (const workflow of [poll, schedule, scalars]) {
    const { workflow: written, errors } = untouched(workflow);
    expect(written).toEqual(workflow);
    expect(errors).toEqual({});
  }
});

test("a stored false, an empty string, an enum's number, a const, an untyped value and a type array keep their type", () => {
  const fields = fieldsFor(scalars).input ?? [];
  expect(fields.map(({ name, kind }) => [name, kind])).toEqual([
    ["mode", "text"],
    ["retries", "number"],
    ["dryRun", "boolean"],
    ["priority", "enum"],
    ["choice", "enum"],
    ["filters", "raw"],
    ["note", "raw"],
    ["level", "raw"],
    ["limit", "raw"],
  ]);
  expect(untouched({ ...scalars, input: { priority: 2, limit: 2, note: "2" } }).workflow.input).toEqual({
    priority: 2,
    limit: 2,
    note: "2",
  });
});

test("poll settings a schema allows beside its properties, and an input under a combinator, are kept whole", () => {
  const open = { ...settingsSchema, additionalProperties: { type: "string" } };
  const combined = { type: "object", properties: { a: { type: "string" } }, oneOf: [{ required: ["a"] }] };
  const workflow = {
    ...poll,
    trigger: { ...poll.trigger, with: { leaseSeconds: 60, region: "eu" } },
    input: { a: "x" },
  };
  const fields = fieldsFor(workflow, combined, open);
  expect(fields).toEqual({ input: undefined, settings: undefined });
  expect(untouched(workflow, fields).workflow).toEqual(workflow);
  const unlisted = { ...poll, trigger: { ...poll.trigger, with: { leaseSeconds: 60, region: "eu" } } };
  expect(fieldsFor(unlisted).settings).toBeUndefined();
  expect(untouched(unlisted).workflow).toEqual(unlisted);
  expect(untouched(poll, { input: undefined, settings: undefined }).workflow).toEqual(poll);
});

test("each kind of field writes an edit with its type, and an emptied optional field removes its property", () => {
  const form = formOf(scalars);
  const input = {
    mode: "deep",
    retries: "3",
    dryRun: true,
    priority: "0",
    choice: "1",
    filters: '{ "tag": "vip" }',
    note: "",
    level: '"strict"',
    limit: "null",
  };
  expect(workflowOf({ ...form, input }, fieldsFor(scalars)).workflow.input).toEqual({
    mode: "deep",
    retries: 3,
    dryRun: true,
    priority: 1,
    choice: "1",
    filters: { tag: "vip" },
    level: "strict",
    limit: null,
  });
});

test("a touched checkbox writes what it shows, an untouched one keeps what was stored", () => {
  const fields = fieldsFor(poll);
  expect(workflowOf({ ...formOf(poll), input: { dryRun: false } }, fields).workflow.input).toEqual({
    ...poll.input,
    dryRun: false,
  });
  expect(untouched(poll).workflow.input).not.toHaveProperty("dryRun");
});

test("a required checkbox or text is written with what it shows once the input is edited or new, not untouched", () => {
  const required = { ...inputSchema, required: ["items", "mode", "dryRun"] };
  const fresh = { name: "n", task: poll.task, trigger: schedule.trigger, enabled: true };
  const fields = { input: fieldsOf(required, undefined, ["items"]), settings: [] };
  expect(workflowOf(formOf(fresh), fields).workflow.input).toEqual({ mode: "", dryRun: false });
  expect(workflowOf({ ...formOf(poll), input: { mode: "" } }, fieldsFor(poll, required)).workflow.input).toEqual({
    ...poll.input,
    mode: "",
    dryRun: false,
  });
  expect(workflowOf(formOf(poll), fieldsFor(poll, required)).workflow).toEqual(poll);
  expect(workflowOf(formOf(schedule), fieldsFor(schedule, required)).workflow).toEqual(schedule);
});

test("JSON that does not parse, or a whole input that is no object, is an error under its path", () => {
  const form = { ...formOf(poll), input: { filters: "{tag" } };
  expect(workflowOf(form, fieldsFor(poll)).errors).toEqual({ "input/filters": "Not valid JSON." });
  const whole = { input: undefined, settings: undefined };
  expect(workflowOf({ ...form, input: "[1]" }, whole).errors).toEqual({ input: "Must be a JSON object." });
  expect(workflowOf({ ...form, input: "{" }, whole).errors).toEqual({ input: "Not valid JSON." });
  expect(workflowOf({ ...form, input: '{ "a": [1] }' }, whole).workflow.input).toEqual({ a: [1] });
  expect(workflowOf({ ...form, input: " " }, whole).workflow).not.toHaveProperty("input");
});

test("a number too large for JSON, in a field or in the whole input, is refused rather than written as null", () => {
  const form = { ...formOf(poll), input: { filters: '{ "limit": [1e400] }' } };
  expect(workflowOf(form, fieldsFor(poll)).errors).toEqual({
    "input/filters": "Not valid JSON: a number is too large.",
  });
  const whole = { input: undefined, settings: undefined };
  expect(workflowOf({ ...form, input: '{ "a": -1e400 }' }, whole).errors).toEqual({
    input: "Not valid JSON: a number is too large.",
  });
});

test("JSON nested too deep to walk is refused under its field rather than thrown", () => {
  const deep = "[".repeat(12_000) + "1e400" + "]".repeat(12_000);
  const form = { ...formOf(poll), input: { filters: deep } };
  expect(workflowOf(form, fieldsFor(poll)).errors).toEqual({ "input/filters": "Not valid JSON: nested too deep." });
});

test("only what is drawn is checked and written: hidden poll settings, or edits of a kind not drawn, count for nothing", () => {
  const scheduled = { ...formOf(poll), kind: "schedule" as const, cron: "@hourly", settings: "{" };
  expect(workflowOf(scheduled, { input: fieldsFor(poll).input, settings: undefined }).errors).toEqual({});
  expect(workflowOf({ ...formOf(poll), input: '{ "mode": "x" }' }, fieldsFor(poll)).workflow).toEqual(poll);
  const whole = { input: undefined, settings: undefined };
  expect(workflowOf({ ...formOf(poll), input: { mode: "deep" } }, whole).workflow).toEqual(poll);
});

test("a changed task or source starts its part from empty, and choosing the base's again restores it", () => {
  const fields = fieldsFor(poll);
  const moved = workflowOf({ ...formOf(poll), task: "other", source: "elsewhere", settings: {} }, fields).workflow;
  expect(moved.input).toEqual({ mode: "" });
  expect(moved.trigger).toEqual({ source: "elsewhere", every: 7200, overlap: true });
  const back = workflowOf({ ...formOf(poll), task: poll.task, source: poll.trigger.source }, fields).workflow;
  expect(back).toEqual(poll);
});

test("an existing workflow moved to another polled source has its required poll settings written as they show", () => {
  const required = {
    type: "object",
    properties: { queue: { type: "string" }, paused: { type: "boolean" } },
    required: ["queue", "paused"],
    additionalProperties: false,
  };
  // The settings are drawn as the new source's, with none stored.
  const fields = { input: fieldsFor(poll).input, settings: fieldsOf(required, undefined) };
  const moved = workflowOf({ ...formOf(poll), source: "elsewhere" }, fields).workflow;
  expect(moved.trigger).toEqual({
    source: "elsewhere",
    every: 7200,
    with: { queue: "", paused: false },
    overlap: true,
  });
});

test("a schedule writes an edited expression and zone, an empty zone left out", () => {
  const form = formOf(schedule);
  expect(form).toMatchObject({ kind: "schedule", cron: "0 7 * * *", zone: "Europe/Stockholm", source: "" });
  expect(workflowOf({ ...form, zone: "" }, fieldsFor(schedule)).workflow.trigger).toEqual({
    source: "schedule",
    with: { cron: "0 7 * * *" },
  });
});

test("a poll switched to a schedule drops its interval and settings, but keeps overlap", () => {
  const form = { ...formOf(poll), kind: "schedule" as const, cron: "@hourly" };
  expect(workflowOf(form, fieldsFor(poll)).workflow.trigger).toEqual({
    source: "schedule",
    with: { cron: "@hourly" },
    overlap: true,
  });
});

test("an edited interval and name are written, and a workflow moved to unsorted loses its folder", () => {
  const form = { ...formOf(poll), name: "nudge-2", every: "30", unit: "min" as const, folder: "" };
  const { workflow } = workflowOf(form, fieldsFor(poll));
  expect(workflow).toEqual({ ...poll, name: "nudge-2", trigger: { ...poll.trigger, every: 1800 }, folder: undefined });
  expect("folder" in workflow).toBe(false);
});

const answer: SettingsAnswer = {
  version: 4,
  settings: settingsOf({ workflows: [poll, schedule], server: { maxSessions: 1 } }),
  problems: [],
};

test("a save replaces the workflow with its ID or adds one no workflow holds the ID of, and a delete takes it out", () => {
  const renamed = { ...schedule, name: "digest-2" };
  expect(saveBody(answer, renamed)).toEqual({
    version: 4,
    settings: settingsOf({ workflows: [poll, renamed], server: { maxSessions: 1 } }),
  });
  const fresh = { name: renamed.name, task: renamed.task, trigger: renamed.trigger, enabled: true };
  expect(saveBody(answer, fresh).settings.workflows).toEqual([poll, schedule, fresh]);
  const ided = { id: "6f1c2b9e-3d4a-4e8b-9c7d-1a2b3c4d5e6f", ...fresh };
  expect(saveBody(answer, ided).settings.workflows).toEqual([poll, schedule, ided]);
  expect(deleteBody(answer, "w1")).toEqual({
    version: 4,
    settings: settingsOf({ workflows: [schedule], server: { maxSessions: 1 } }),
  });
});

test("a property is read only from the object's own members, so one named like an object's method is none", () => {
  expect(own({}, "constructor")).toBeUndefined();
  expect(own({}, "toString")).toBeUndefined();
  expect(own({ constructor: "a" }, "constructor")).toBe("a");
  expect(own(undefined, "a")).toBeUndefined();
});
