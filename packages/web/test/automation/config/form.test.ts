import { expect, test } from "vitest";

import { fieldsOf } from "../../../src/schema-form/fields.js";
import type { Values } from "../../../src/schema-form/values.js";
import { type FormFields, formOf, type AutomationDraft, automationOf } from "../../../src/automation/config/form.js";

/** The task's input schema, and its source's settings schema, of most automations here. */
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
  automation: AutomationDraft,
  input: unknown = inputSchema,
  settings: unknown = settingsSchema,
): FormFields => ({
  input: fieldsOf(input, automation.input, ["items"]),
  settings: automation.producer.kind === "schedule" ? [] : fieldsOf(settings, automation.producer.settings),
});

/** The automation the form writes when nothing in it is edited. */
const untouched = (automation: AutomationDraft, fields = fieldsFor(automation)) =>
  automationOf(formOf(automation), fields);

/** The form of an automation in whose input a text or values of the fields are typed. */
function typing(automation: AutomationDraft, typed: string | Values, { input } = fieldsFor(automation)) {
  const edits = typeof typed === "string" ? { text: typed } : { fields: input ?? [], values: typed };
  return { ...formOf(automation), inputs: new Map([[automation.taskId, edits]]) };
}

const claim = { kind: "poll" as const, taskId: "claim", everyMs: 7_200_000 };
const poll = {
  ...{ automationId: "w1", name: "nudge", setId: "ops", taskId: "nudge" },
  producer: { ...claim, settings: { leaseSeconds: 600, queue: "support" } },
  input: { mode: "quick", retries: 5, filters: { tag: "vip" } },
};
const schedule: AutomationDraft = {
  ...{ automationId: "w2", name: "digest", setId: null, taskId: "digest", input: {} },
  producer: { kind: "schedule", cron: "0 7 * * *", timezone: "Europe/Stockholm" },
};
const scalars: AutomationDraft = {
  ...schedule,
  input: { mode: "", dryRun: false, priority: 2, choice: null, level: "strict", note: 3, limit: null },
};
test("an automation saved without an edit is written back exactly as stored", () => {
  for (const automation of [poll, schedule, scalars]) {
    const { automation: written, errors } = untouched(automation);
    expect({ automationId: automation.automationId, setId: automation.setId, ...written }).toEqual(automation);
    expect(errors).toEqual({});
  }
});

test("a stored false, an empty string, an enum's number, a const, an untyped value and a type array keep their type", () => {
  expect(untouched({ ...scalars, input: { priority: 2, limit: 2, note: "2" } }).automation.input).toEqual({
    priority: 2,
    limit: 2,
    note: "2",
  });
});

test("poll settings a schema allows beside its properties, and an input under a combinator, are kept whole", () => {
  const open = { ...settingsSchema, additionalProperties: { type: "string" } };
  const combined = { type: "object", properties: { a: { type: "string" } }, oneOf: [{ required: ["a"] }] };
  const producer = { ...claim, settings: { leaseSeconds: 60, region: "eu" } };
  const automation = { ...poll, producer, input: { a: "x" } };
  const fields = fieldsFor(automation, combined, open);
  expect(fields).toEqual({ input: undefined, settings: undefined });
  expect(untouched(automation, fields).automation).toMatchObject({ producer, input: { a: "x" } });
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
  expect(automationOf(typing(scalars, typed), fieldsFor(scalars)).automation.input).toEqual({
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
  expect(automationOf(typing(poll, { dryRun: false }), fields).automation.input).toEqual({
    ...poll.input,
    dryRun: false,
  });
  expect(untouched(poll).automation.input).not.toHaveProperty("dryRun");
});

test("a required checkbox or text is written with what it shows once the input is edited or new, not untouched", () => {
  const required = { ...inputSchema, required: ["items", "mode", "dryRun"] };
  const fresh = { name: "n", setId: null, taskId: poll.taskId, producer: schedule.producer, input: {} };
  const fields = { input: fieldsOf(required, undefined, ["items"]), settings: [] };
  expect(automationOf(formOf(fresh), fields).automation.input).toEqual({ mode: "", dryRun: false });
  const drawn = fieldsFor(poll, required);
  expect(automationOf(typing(poll, { mode: "" }, drawn), drawn).automation.input).toEqual({
    ...poll.input,
    mode: "",
    dryRun: false,
  });
  expect(automationOf(formOf(poll), drawn).automation.input).toEqual(poll.input);
});

test("a number or JSON that does not parse, or a whole input that is no object, is an error under its path", () => {
  expect(automationOf(typing(poll, { retries: "1e" }), fieldsFor(poll)).errors).toEqual({
    "input/retries": "Must be a number.",
  });
  expect(automationOf(typing(poll, { filters: "{tag" }), fieldsFor(poll)).errors).toEqual({
    "input/filters": "Not valid JSON.",
  });
  const whole = { input: undefined, settings: undefined };
  expect(automationOf(typing(poll, "[1]"), whole).errors).toEqual({ input: "Must be a JSON object." });
  expect(automationOf(typing(poll, "{"), whole).errors).toEqual({ input: "Not valid JSON." });
  expect(automationOf(typing(poll, '{ "a": [1] }'), whole).automation.input).toEqual({ a: [1] });
  expect(automationOf(typing(poll, " "), whole).automation.input).toEqual({});
});

test("JSON nested too deep to walk is refused under its field rather than thrown", () => {
  const deep = "[".repeat(12_000) + "1e400" + "]".repeat(12_000);
  expect(automationOf(typing(poll, { filters: deep }), fieldsFor(poll)).errors).toEqual({
    "input/filters": "Not valid JSON: nested too deep.",
  });
});

test("what was typed is written as it was typed though its task was published anew since", () => {
  const properties = { ...inputSchema.properties, priority: { enum: [3, 2, 1] } };
  const newest = fieldsFor(poll, { ...inputSchema, properties });
  expect(automationOf(typing(poll, { priority: "0" }), newest).automation.input).toEqual({
    ...poll.input,
    priority: 1,
  });
  expect(automationOf(typing(poll, '{ "tone": "dry" }'), newest).automation.input).toEqual({ tone: "dry" });
});

test("poll settings that are typed count for nothing in a schedule", () => {
  const scheduled = { ...formOf(poll), kind: "schedule" as const, settings: new Map([["claim", { text: "{" }]]) };
  expect(automationOf(scheduled, fieldsFor(poll)).errors).toEqual({});
});

test("a changed task or source starts its part from empty, and its required settings are written as they show", () => {
  const moved = { ...formOf(poll), task: "other", source: "elsewhere" };
  const required = { ...settingsSchema, properties: { queue: { type: "string" } }, required: ["queue"] };
  const fields = { input: fieldsFor(poll).input, settings: fieldsOf(required, undefined) };
  expect(automationOf(moved, fields).automation).toEqual({
    ...{ name: "nudge", taskId: "other", input: { mode: "" } },
    producer: { ...claim, taskId: "elsewhere", settings: { queue: "" } },
  });
});

test("an edited schedule, interval and name are written, an empty zone as the server tells it", () => {
  const form = formOf(schedule);
  expect(form).toMatchObject({ kind: "schedule", cron: "0 7 * * *", zone: "Europe/Stockholm", source: "" });
  expect(automationOf({ ...form, cron: "@daily", zone: "" }, fieldsFor(schedule)).automation.producer).toEqual({
    ...{ kind: "schedule", cron: "@daily", timezone: "UTC" },
  });
  const often = { ...formOf(poll), name: "nudge-2", every: "30", unit: "min" as const };
  expect(automationOf(often, fieldsFor(poll)).automation).toMatchObject({
    name: "nudge-2",
    producer: { everyMs: 1_800_000 },
  });
});

test("a number too large for JSON is refused rather than written as null", () => {
  expect(automationOf(typing(poll, { filters: '{ "limit": [1e400] }' }), fieldsFor(poll)).errors).toEqual({
    "input/filters": "Not valid JSON: a number is too large.",
  });
});
