import type { Field } from "./fields.js";
import { type Edits, type FieldValue, parsed, shownValue, type Stored, typed, type Values } from "./values.js";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** How an object is edited: the edits, the fields drawn, none for one JSON text, its key, and whether it is new. */
export interface Editing {
  readonly edits: Edits;
  readonly fields: readonly Field[] | undefined;
  readonly key: string;
  readonly fresh: boolean;
}

/**
 * The object `stored` becomes with `edits`, and the errors that keep it from being written, each under `key` and
 * the field's name, or under `key` for the whole JSON text. A property no edit names is kept exactly as stored, and
 * no edit leaves a stored `undefined` as it was. Only edits of the kind drawn count, a JSON text for one drawn as a
 * whole and values for fields, since the drawing can change under edits when the contracts are read again. Once the
 * object is edited, or `fresh`, written from the form for a new workflow or task, a required field it lacks is written
 * as it shows, a checkbox `false` and a text empty.
 */
export function edited(stored: Stored, { edits, fields, key, fresh }: Editing) {
  if ((typeof edits === "string") !== (fields === undefined)) {
    return { value: stored, errors: {} };
  }
  if (typeof edits === "string") {
    return editedWhole(stored, edits, key);
  }
  return editedFields(stored, { edits, fields: fields ?? [], key, fresh });
}

/** The object one JSON text writes, none for an empty text, or the stored one and why the text is refused. */
function editedWhole(stored: Stored, text: string, key: string) {
  const errors: Record<string, string> = {};
  if (text.trim() === "") {
    return { value: undefined, errors };
  }
  const whole = parsed(text);
  if (typeof whole !== "string" && isObject(whole.value)) {
    return { value: whole.value, errors };
  }
  errors[key] = typeof whole === "string" ? whole : "Must be a JSON object.";
  return { value: stored, errors };
}

interface FieldEdits {
  readonly edits: Values;
  readonly fields: readonly Field[];
  readonly key: string;
  readonly fresh: boolean;
}

/** The object the fields' edits write over the stored one, and the errors under each field refused. */
function editedFields(stored: Stored, { edits, fields, key, fresh }: FieldEdits) {
  const errors: Record<string, string> = {};
  const value = new Map(Object.entries(stored ?? {}));
  const values = new Map(Object.entries(edits));
  const filled = fresh || values.size > 0;
  for (const field of fields) {
    const edit = values.get(field.name) ?? requiredEdit(field, filled && !value.has(field.name));
    if (edit !== undefined) {
      writeField({ value, errors, key }, field, edit);
    }
  }
  return { value: stored === undefined && value.size === 0 ? undefined : Object.fromEntries(value), errors };
}

/** What a required field it lacks is written as, once the object is filled; none for an optional one. */
const requiredEdit = (field: Field, lacking: boolean) =>
  lacking && !field.optional ? shownValue(field, undefined) : undefined;

interface Written {
  readonly value: Map<string, unknown>;
  readonly errors: Record<string, string>;
  readonly key: string;
}

/** Writes a field's edit into the object, removes it when emptied, or puts why it is refused under its name. */
function writeField({ value, errors, key }: Written, field: Field, edit: FieldValue) {
  const written = typed(field, edit);
  if (typeof written === "string") {
    errors[key + "/" + field.name] = written;
  } else if (written === undefined) {
    value.delete(field.name);
  } else {
    value.set(field.name, written.value);
  }
}
