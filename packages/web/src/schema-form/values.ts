import type { Field } from "./fields.js";

/** What a field holds while it is edited: a checkbox's state, an enum member's index, or the text of any other field. */
export type FieldValue = string | boolean;
export type Values = Readonly<Record<string, FieldValue>>;

/**
 * What was typed of a fixed input or a poll's settings: the whole JSON text, or each edited field's value by its name
 * with the fields that it was typed in, since a newer schema may mean something else by it.
 */
export type Edits = { readonly text: string } | { readonly fields: readonly Field[]; readonly values: Values };

/** The fields to draw, `undefined` for one JSON text: the newest only where nothing is typed. */
export function drawnFields(edits: Edits | undefined, newest: readonly Field[] | undefined) {
  if (edits === undefined) {
    return newest;
  }
  return "text" in edits ? undefined : edits.fields;
}

/** An object of an automation such as its fixed input, as stored, `undefined` when it has none. */
export type Stored = Readonly<Record<string, unknown>> | undefined;

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

/** An object's own property `name`, so that one named like a member every object inherits, `toString`, is none. */
export const own = <T>(object: Readonly<Record<string, T>> | undefined, name: string): T | undefined =>
  object !== undefined && Object.hasOwn(object, name) ? object[name] : undefined;

/** What a field shows of a stored value it was not edited from. */
export function shownValue(field: Field, value: unknown): FieldValue {
  if (field.kind === "boolean") {
    return value === true;
  }
  if (field.kind === "enum") {
    const at = field.options.indexOf(value);
    return at < 0 ? "" : String(at);
  }
  if (value === undefined) {
    return "";
  }
  if (field.kind === "raw") {
    return pretty(value);
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** What the one JSON text of a whole object shows of it as stored. */
export const wholeText = (stored: Stored) => (stored === undefined ? "" : pretty(stored));

const finite = (value: unknown): boolean =>
  typeof value === "number"
    ? Number.isFinite(value)
    : typeof value !== "object" || value === null || Object.values(value).every(finite);

/**
 * A JSON text's value, or why it is refused: it does not parse, holds a number too large for JSON to keep, or is
 * nested too deep to walk, which overflows the stack with an error whose kind differs between browsers.
 */
export const parsed = (text: string): { value: unknown } | string => {
  try {
    const value = JSON.parse(text) as unknown;
    return finite(value) ? { value } : "Not valid JSON: a number is too large.";
  } catch (error) {
    return error instanceof SyntaxError ? "Not valid JSON." : "Not valid JSON: nested too deep.";
  }
};

/**
 * A field's edited value as written, `undefined` for one emptied, which removes the property, though a required text
 * is written empty, or why it is refused.
 */
export function typed(field: Field, value: FieldValue): { value: unknown } | undefined | string {
  if (typeof value === "boolean") {
    return { value };
  }
  if (field.kind === "text" ? value === "" : value.trim() === "") {
    return field.kind === "text" && !field.optional ? { value } : undefined;
  }
  if (field.kind === "number") {
    return Number.isFinite(Number(value)) ? { value: Number(value) } : "Must be a number.";
  }
  if (field.kind === "enum") {
    return { value: field.options[Number(value)] };
  }
  if (field.kind === "text") {
    return { value };
  }
  return parsed(value);
}
