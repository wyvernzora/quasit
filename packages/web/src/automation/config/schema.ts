import type { SavedTask } from "@quasit/api/internal";

import { fieldsOf, isSchema, propertiesOf } from "../../schema-form/fields.js";
import { parsed, type Stored } from "../../schema-form/values.js";
import { taskName, type LiveTasks } from "../../automations/live/entries.js";

/** The schema that a text holds, or nothing if it is no JSON. */
function schemaOf(text: string) {
  const read = parsed(text);
  return typeof read === "string" ? undefined : read.value;
}

/** Whether an automation can start a task: its input schema declares `items`. */
export const isStartable = ({ inputSchemaText }: SavedTask) => "items" in propertiesOf(schemaOf(inputSchemaText));

/** Whether an automation can poll a task: its output schema declares `items` as an array. */
export function isPollable({ outputSchemaText }: SavedTask) {
  const { items } = propertiesOf(schemaOf(outputSchemaText));
  return isSchema(items) && items.type === "array";
}

/** The published tasks that fit by their names, as a select offers them, and the one chosen though it does not fit. */
export function taskOptions(tasks: LiveTasks, fits: (task: SavedTask) => boolean, chosen = "") {
  const fitting = [...(tasks?.values() ?? [])].filter(fits).map(({ taskId, name }) => ({ id: taskId, name }));
  const isOffered = chosen === "" || fitting.some(({ id }) => id === chosen);
  const offered = isOffered ? fitting : [...fitting, { id: chosen, name: taskName(chosen, tasks) }];
  return offered.toSorted((a, b) => a.name.localeCompare(b.name));
}

/** The fields of an automation's fixed input: its task's input but `items`, or `undefined` for one JSON text. */
export function inputFields(task: SavedTask | undefined, stored: Stored) {
  return task && fieldsOf(schemaOf(task.inputSchemaText), stored, ["items"]);
}

/** The fields of a poll's settings: what its source declares under `settings`, or `undefined` for one JSON text. */
export function settingsFields(source: SavedTask | undefined, stored: Stored) {
  const declared = source && propertiesOf(schemaOf(source.inputSchemaText)).settings;
  return source && fieldsOf(declared ?? { additionalProperties: false }, stored);
}
