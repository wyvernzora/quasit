import type { Field } from "./schema-fields.js";

/** What a field holds while it is edited: a checkbox's state, an enum member's index, or the text of any other field. */
export type FieldValue = string | boolean;
export type Values = Readonly<Record<string, FieldValue>>;

/** The edits of a fixed input or a poll's settings: each edited field's value by its name, or the whole JSON text. */
export type Edits = Values | string;

/** An object of a workflow such as its fixed input, as stored, `undefined` when it has none. */
export type Stored = Readonly<Record<string, unknown>> | undefined;

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

/** An object's own property `name`, so that one named like a member every object inherits, `toString`, is none. */
export const own = <T>(object: Readonly<Record<string, T>> | undefined, name: string): T | undefined =>
  object !== undefined && Object.hasOwn(object, name) ? object[name] : undefined;

/** What a field shows of a stored value it was not edited from. */
export function shownValue(field: Field, value: unknown): FieldValue {
  if (field.kind === "boolean") return value === true;
  if (field.kind === "enum") {
    const at = field.options.indexOf(value);
    return at < 0 ? "" : String(at);
  }
  if (value === undefined) return "";
  if (field.kind === "raw") return pretty(value);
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

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A field's edited value as written, `undefined` for one emptied, which removes the property, though a required text
 * is written empty, or why it is refused.
 */
function typed(field: Field, value: FieldValue): { value: unknown } | undefined | string {
  if (typeof value === "boolean") return { value };
  if (field.kind === "raw" ? value.trim() === "" : value === "")
    return field.kind === "text" && !field.optional ? { value } : undefined;
  if (field.kind === "number") return { value: Number(value) };
  if (field.kind === "enum") return { value: field.options[Number(value)] };
  if (field.kind === "text") return { value };
  return parsed(value);
}

/**
 * The object `stored` becomes with `edits`, and the errors that keep it from being written, each under `key` and
 * the field's name, or under `key` for the whole JSON text. A property no edit names is kept exactly as stored, and
 * no edit leaves a stored `undefined` as it was. Only edits of the kind drawn count, a JSON text for one drawn as a
 * whole and values for fields, since the drawing can change under edits when the contracts are read again. Once the
 * object is edited, or `fresh`, written from the form for a new workflow or task, a required field it lacks is written
 * as it shows, a checkbox `false` and a text empty.
 */
export function edited(
  stored: Stored,
  edits: Edits,
  fields: readonly Field[] | undefined,
  key: string,
  fresh: boolean,
) {
  const errors: Record<string, string> = {};
  if ((typeof edits === "string") !== (fields === undefined)) return { value: stored, errors };
  if (typeof edits === "string") {
    if (edits.trim() === "") return { value: undefined, errors };
    const whole = parsed(edits);
    if (typeof whole !== "string" && isObject(whole.value)) return { value: whole.value, errors };
    errors[key] = typeof whole === "string" ? whole : "Must be a JSON object.";
    return { value: stored, errors };
  }
  const value = new Map(Object.entries(stored ?? {}));
  const values = new Map(Object.entries(edits));
  const filled = fresh || values.size > 0;
  for (const field of fields ?? []) {
    const { name, optional } = field;
    const edit =
      values.get(name) ?? (filled && !optional && !value.has(name) ? shownValue(field, undefined) : undefined);
    if (edit === undefined) continue;
    const written = typed(field, edit);
    if (typeof written === "string") errors[key + "/" + name] = written;
    else if (written === undefined) value.delete(name);
    else value.set(name, written.value);
  }
  return { value: stored === undefined && value.size === 0 ? undefined : Object.fromEntries(value), errors };
}
