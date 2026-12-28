import { FieldError, Fieldset, fieldId, FormField } from "../controls/form.js";

import { type Edits, own, shownValue, type Stored, type Values, wholeText } from "./values.js";
import { JsonText, SchemaControl } from "./control.js";
import type { Field } from "./fields.js";

interface Props {
  readonly legend: string;
  readonly lead: string;
  /** What the fieldset says when it has no fields, or nothing to leave it out. */
  readonly none?: string;
  /** What it says when it is one JSON text. */
  readonly whole: string;
  /** The fieldset's key, `input` or `with`, under which its fields' errors are. */
  readonly name: string;
  /** Its fields, `undefined` for one JSON text of the whole object. */
  readonly fields: readonly Field[] | undefined;
  /** The object as stored, which a field shows until it is edited. */
  readonly stored: Stored;
  readonly edits: Edits;
  readonly errors: Readonly<Record<string, string>>;
  readonly onChange: (edits: Edits) => void;
}

/**
 * A fieldset made from a schema: one field per property, labelled by its name in mono, its help under it, or one JSON
 * text of the whole object, each showing what is stored until it is edited.
 */
export function SchemaFieldset({ legend, lead, none, whole, name, fields, stored, edits, errors, onChange }: Props) {
  if (fields?.length === 0 && none === undefined) {
    return null;
  }
  const values = fieldValues(edits);
  return (
    <Fieldset legend={legend} id={fieldId(name)} tabIndex={-1}>
      <span className="text-[12.5px] text-ink-2">{fields ? lead : whole}</span>
      {errors[name] !== undefined && <FieldError>{errors[name]}</FieldError>}
      {fields === undefined && wholeJson({ name, edits, stored, error: errors[name], onChange })}
      {fields?.length === 0 && <span className="text-[12.5px] text-ink-2">{none}</span>}
      {fields?.map(field => schemaField({ field, key: name + "/" + field.name, values, stored, errors, onChange }))}
    </Fieldset>
  );
}

/** The fields' edited values, none while the object is edited as one JSON text. */
const fieldValues = (edits: Edits): Values => (typeof edits === "string" ? {} : edits);

interface WholeJson {
  readonly name: string;
  readonly edits: Edits;
  readonly stored: Stored;
  readonly error: string | undefined;
  readonly onChange: (edits: Edits) => void;
}

/** The one JSON text of the whole object, what is stored until it is edited. */
const wholeJson = ({ name, edits, stored, error, onChange }: WholeJson) => (
  <JsonText
    name={name + "#json"}
    value={typeof edits === "string" ? edits : wholeText(stored)}
    error={error}
    onChange={onChange}
  />
);

interface SchemaField {
  readonly field: Field;
  /** The field's key: the fieldset's key and the field's name. */
  readonly key: string;
  readonly values: Values;
  readonly stored: Stored;
  readonly errors: Readonly<Record<string, string>>;
  readonly onChange: (edits: Edits) => void;
}

/** A field labelled by its name in mono, its help under it, showing what is stored until it is edited. */
const schemaField = ({ field, key, values, stored, errors, onChange }: SchemaField) => (
  <FormField
    key={field.name}
    name={key}
    mono
    label={field.name + (field.optional ? " (optional)" : "")}
    help={field.help}
    error={errors[key]}
  >
    <SchemaControl
      field={field}
      name={key}
      value={own(values, field.name) ?? shownValue(field, own(stored, field.name))}
      error={errors[key]}
      onChange={value => {
        onChange({ ...values, [field.name]: value });
      }}
    />
  </FormField>
);
