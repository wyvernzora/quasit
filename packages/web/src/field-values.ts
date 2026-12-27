import type { Field } from "./workflow-schema.js";

/** What a field holds while it is edited: a checkbox's state, or the text of any other field. */
export type FieldValue = string | boolean;
export type Values = Readonly<Record<string, FieldValue>>;

function shown(field: Field, value: unknown): FieldValue {
  if (field.kind === "boolean") return value === true;
  if (value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** The fields' values as a form shows them, read from an object such as a workflow's fixed input. */
export const valuesOf = (fields: readonly Field[], given: Readonly<Record<string, unknown>> | undefined): Values =>
  Object.fromEntries(fields.map(field => [field.name, shown(field, given?.[field.name])]));

/**
 * The object the fields' values write: a number as a number, JSON parsed, a ticked checkbox as `true`, an unticked
 * one as `false` only when it is required, and an empty field left out. A JSON field that does not parse is not
 * written; its error is under `key` and its name.
 */
export function written(fields: readonly Field[], values: Values, key: string) {
  const value: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const typed = values[field.name] ?? shown(field, undefined);
    if (typeof typed === "boolean") {
      if (typed || !field.optional) value[field.name] = typed;
    } else if (typed === "") continue;
    else if (field.kind === "number") value[field.name] = Number(typed);
    else if (field.kind !== "json") value[field.name] = typed;
    else
      try {
        value[field.name] = JSON.parse(typed) as unknown;
      } catch {
        errors[key + "/" + field.name] = "Not valid JSON.";
      }
  }
  return { value, errors };
}
