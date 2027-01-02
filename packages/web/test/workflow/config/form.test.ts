import { expect, test } from "vitest";

import { fieldsOf } from "../../../src/schema-form/fields.js";
import type { Values } from "../../../src/schema-form/values.js";
import { type FormFields, formOf, type WorkflowDraft, workflowOf } from "../../../src/workflow/config/form.js";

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
  workflow: WorkflowDraft,
  input: unknown = inputSchema,
  settings: unknown = settingsSchema,
): FormFields => ({
  input: fieldsOf(input, workflow.input, ["items"]),
  settings: workflow.producer.kind === "schedule" ? [] : fieldsOf(settings, workflow.producer.settings),
});

/** The workflow the form writes when nothing in it is edited. */
const untouched = (workflow: WorkflowDraft, fields = fieldsFor(workflow)) => workflowOf(formOf(workflow), fields);

/** The form of a workflow in whose input a text or values of the fields are typed. */
function typing(workflow: WorkflowDraft, typed: string | Values, { input } = fieldsFor(workflow)) {
  const edits = typeof typed === "string" ? { text: typed } : { fields: input ?? [], values: typed };
  return { ...formOf(workflow), inputs: new Map([[workflow.taskId, edits]]) };
}

const claim = { kind: "poll" as const, taskId: "claim", everyMs: 7_200_000 };
const poll = {
  ...{ workflowId: "w1", name: "nudge", setId: "ops", taskId: "nudge" },
  producer: { ...claim, settings: { leaseSeconds: 600, queue: "support" } },
  input: { mode: "quick", retries: 5, filters: { tag: "vip" } },
};
const schedule: WorkflowDraft = {
  ...{ workflowId: "w2", name: "digest", setId: null, taskId: "digest", input: {} },
  producer: { kind: "schedule", cron: "0 7 * * *", timezone: "Europe/Stockholm" },
};
const scalars: WorkflowDraft = {
  ...schedule,
  input: { mode: "", dryRun: false, priority: 2, choice: null, level: "strict", note: 3, limit: null },
};
test("a workflow saved without an edit is written back exactly as stored", () => {
  for (const workflow of [poll, schedule, scalars]) {
    const { workflow: written, errors } = untouched(workflow);
    expect({ workflowId: workflow.workflowId, setId: workflow.setId, ...written }).toEqual(workflow);
    expect(errors).toEqual({});
  }
});

test("a stored false, an empty string, an enum's number, a const, an untyped value and a type array keep their type", () => {
  expect(untouched({ ...scalars, input: { priority: 2, limit: 2, note: "2" } }).workflow.input).toEqual({
    priority: 2,
    limit: 2,
    note: "2",
  });
});

test("poll settings a schema allows beside its properties, and an input under a combinator, are kept whole", () => {
  const open = { ...settingsSchema, additionalProperties: { type: "string" } };
  const combined = { type: "object", properties: { a: { type: "string" } }, oneOf: [{ required: ["a"] }] };
  const producer = { ...claim, settings: { leaseSeconds: 60, region: "eu" } };
  const workflow = { ...poll, producer, input: { a: "x" } };
  const fields = fieldsFor(workflow, combined, open);
  expect(fields).toEqual({ input: undefined, settings: undefined });
  expect(untouched(workflow, fields).workflow).toMatchObject({ producer, input: { a: "x" } });
  expect(fieldsFor({ ...poll, producer }).settings).toBeUndefined();
});

test("each kind of field writes an edit with its type, and an emptied optional field removes its property", () => {
  const typed = {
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
  expect(workflowOf(typing(scalars, typed), fieldsFor(scalars)).workflow.input).toEqual({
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
  expect(workflowOf(typing(poll, { dryRun: false }), fields).workflow.input).toEqual({
    ...poll.input,
    dryRun: false,
  });
  expect(untouched(poll).workflow.input).not.toHaveProperty("dryRun");
});

test("a required checkbox or text is written with what it shows once the input is edited or new, not untouched", () => {
  const required = { ...inputSchema, required: ["items", "mode", "dryRun"] };
  const fresh = { name: "n", setId: null, taskId: poll.taskId, producer: schedule.producer, input: {} };
  const fields = { input: fieldsOf(required, undefined, ["items"]), settings: [] };
  expect(workflowOf(formOf(fresh), fields).workflow.input).toEqual({ mode: "", dryRun: false });
  const drawn = fieldsFor(poll, required);
  expect(workflowOf(typing(poll, { mode: "" }, drawn), drawn).workflow.input).toEqual({
    ...poll.input,
    mode: "",
    dryRun: false,
  });
  expect(workflowOf(formOf(poll), drawn).workflow.input).toEqual(poll.input);
});

test("a number or JSON that does not parse, or a whole input that is no object, is an error under its path", () => {
  expect(workflowOf(typing(poll, { retries: "1e" }), fieldsFor(poll)).errors).toEqual({
    "input/retries": "Must be a number.",
  });
  expect(workflowOf(typing(poll, { filters: "{tag" }), fieldsFor(poll)).errors).toEqual({
    "input/filters": "Not valid JSON.",
  });
  const whole = { input: undefined, settings: undefined };
  expect(workflowOf(typing(poll, "[1]"), whole).errors).toEqual({ input: "Must be a JSON object." });
  expect(workflowOf(typing(poll, "{"), whole).errors).toEqual({ input: "Not valid JSON." });
  expect(workflowOf(typing(poll, '{ "a": [1] }'), whole).workflow.input).toEqual({ a: [1] });
  expect(workflowOf(typing(poll, " "), whole).workflow.input).toEqual({});
});

test("JSON nested too deep to walk is refused under its field rather than thrown", () => {
  const deep = "[".repeat(12_000) + "1e400" + "]".repeat(12_000);
  expect(workflowOf(typing(poll, { filters: deep }), fieldsFor(poll)).errors).toEqual({
    "input/filters": "Not valid JSON: nested too deep.",
  });
});

test("what was typed is written as it was typed though its task was published anew since", () => {
  const properties = { ...inputSchema.properties, priority: { enum: [3, 2, 1] } };
  const newest = fieldsFor(poll, { ...inputSchema, properties });
  expect(workflowOf(typing(poll, { priority: "0" }), newest).workflow.input).toEqual({ ...poll.input, priority: 1 });
  expect(workflowOf(typing(poll, '{ "tone": "dry" }'), newest).workflow.input).toEqual({ tone: "dry" });
});

test("poll settings that are typed count for nothing in a schedule", () => {
  const scheduled = { ...formOf(poll), kind: "schedule" as const, settings: new Map([["claim", { text: "{" }]]) };
  expect(workflowOf(scheduled, fieldsFor(poll)).errors).toEqual({});
});

test("a changed task or source starts its part from empty, and its required settings are written as they show", () => {
  const moved = { ...formOf(poll), task: "other", source: "elsewhere" };
  const required = { ...settingsSchema, properties: { queue: { type: "string" } }, required: ["queue"] };
  const fields = { input: fieldsFor(poll).input, settings: fieldsOf(required, undefined) };
  expect(workflowOf(moved, fields).workflow).toEqual({
    ...{ name: "nudge", taskId: "other", input: { mode: "" } },
    producer: { ...claim, taskId: "elsewhere", settings: { queue: "" } },
  });
});

test("an edited schedule, interval and name are written, an empty zone as the server tells it", () => {
  const form = formOf(schedule);
  expect(form).toMatchObject({ kind: "schedule", cron: "0 7 * * *", zone: "Europe/Stockholm", source: "" });
  expect(workflowOf({ ...form, cron: "@daily", zone: "" }, fieldsFor(schedule)).workflow.producer).toEqual({
    ...{ kind: "schedule", cron: "@daily", timezone: "UTC" },
  });
  const often = { ...formOf(poll), name: "nudge-2", every: "30", unit: "min" as const };
  expect(workflowOf(often, fieldsFor(poll)).workflow).toMatchObject({
    name: "nudge-2",
    producer: { everyMs: 1_800_000 },
  });
});

test("a number too large for JSON is refused rather than written as null", () => {
  expect(workflowOf(typing(poll, { filters: '{ "limit": [1e400] }' }), fieldsFor(poll)).errors).toEqual({
    "input/filters": "Not valid JSON: a number is too large.",
  });
});
