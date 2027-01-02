import type { SavedTask } from "@quasit/api/internal";

import { fieldsOf, propertiesOf, propertySchema } from "../../schema-form/fields.js";
import { isSchema, type Schema, schemaIn } from "../../json/served-schema.js";
import type { Stored } from "../../schema-form/values.js";
import { taskName, type LiveTasks } from "../../automations/live/entries.js";

/** Whether an automation can start a task: its input schema declares `items`. */
export const isStartable = ({ inputSchemaText }: SavedTask) => "items" in propertiesOf(schemaIn(inputSchemaText));

/** Whether an automation can poll a task: its output schema declares `items` as an array. */
export function isPollable({ outputSchemaText }: SavedTask) {
  const { items } = propertiesOf(schemaIn(outputSchemaText));
  return isSchema(items) && items.type === "array";
}

/** The published tasks that fit by their names, as a select offers them, and the one chosen though it does not fit. */
export function taskOptions(tasks: LiveTasks, fits: (task: SavedTask) => boolean, chosen = "") {
  const fitting = [...(tasks?.values() ?? [])].filter(fits).map(({ taskId, name }) => ({ id: taskId, name }));
  const isOffered = chosen === "" || fitting.some(({ id }) => id === chosen);
  const offered = isOffered ? fitting : [...fitting, { id: chosen, name: taskName(chosen, tasks) }];
  return offered.toSorted((a, b) => a.name.localeCompare(b.name));
}

/** The schema of an automation's fixed input: its task's input but `items`, which the automation gives itself. */
export function inputSchema(task: SavedTask | undefined): Schema | undefined {
  const schema = task && schemaIn(task.inputSchemaText);
  const properties = Object.fromEntries(Object.entries(propertiesOf(schema)).filter(([name]) => name !== "items"));
  const required: readonly unknown[] = Array.isArray(schema?.required) ? schema.required : [];
  return schema && { ...schema, properties, required: required.filter(name => name !== "items") };
}

/** The schema of a poll's settings: what its source declares under `settings`. */
export const settingsSchema = (source: SavedTask | undefined) =>
  propertySchema(source && schemaIn(source.inputSchemaText), "settings");

/** The fields of an automation's fixed input: its task's input but `items`, or `undefined` for one JSON text. */
export function inputFields(task: SavedTask | undefined, stored: Stored) {
  return task && fieldsOf(schemaIn(task.inputSchemaText), stored, ["items"]);
}

/** The fields of a poll's settings: what its source declares under `settings`, or `undefined` for one JSON text. */
export function settingsFields(source: SavedTask | undefined, stored: Stored) {
  const declared = source && propertiesOf(schemaIn(source.inputSchemaText)).settings;
  return source && fieldsOf(declared ?? { additionalProperties: false }, stored);
}
