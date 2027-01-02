import { ConsoleButton } from "../controls/button.js";
import { errorId } from "../controls/field-id.js";
import { FieldError, Fieldset, fieldId, FormField } from "../controls/form.js";
import { JsonField } from "../json/field.js";
import type { Schema } from "../json/served-schema.js";

import { type Edits, type FieldValue, own, shownValue, type Stored, type Values, wholeText } from "./values.js";
import { SchemaControl } from "./control.js";
import { type Field, propertySchema } from "./fields.js";

interface Props {
  readonly legend: string;
  readonly lead: string;
  /** What the fieldset says when it has no fields, or nothing to leave it out. */
  readonly none?: string;
  /** What it says when it is one JSON text. */
  readonly whole: string;
  /** The fieldset's key, `input` or `with`, under which its fields' errors are. */
  readonly name: string;
  /** Its fields `undefined` for one JSON text of the whole object. */
  readonly fields: readonly Field[] | undefined;
  /** Of the whole object, for what is a JSON text. */
  readonly schema: Schema | undefined;
  /** The object as stored, which a field shows until it is edited. */
  readonly stored: Stored;
  readonly edits: Edits | undefined;
  /** Whether what is typed was typed in the fields of an older schema. */
  readonly isOld: boolean;
  readonly errors: Readonly<Record<string, string>>;
  /** Told nothing to drop what is typed. */
  readonly onChange: (edits: Edits | undefined) => void;
}

/**
 * A fieldset made from a schema: one field per property, labelled by its name in mono, its help under it, or one JSON
 * text of the whole object, each showing what is stored until it is edited.
 */
export function SchemaFieldset(props: Props) {
  const { legend, lead, none, whole, name, fields, isOld, errors, onChange } = props;
  if (fields?.length === 0 && none === undefined) {
    return null;
  }
  const error = errors[name];
  const errorAt = errorId(name + jsonKey);
  return (
    <Fieldset legend={legend} id={fieldId(name)} tabIndex={-1} aria-describedby={error && errorAt}>
      {isOld ? oldNote(onChange) : <span className="text-[12.5px] text-ink-2">{fields ? lead : whole}</span>}
      {error !== undefined && <FieldError id={errorAt}>{error}</FieldError>}
      {fields ? fieldList(fields, props) : wholeJson({ ...props, error })}
    </Fieldset>
  );
}

/** The fields of an object, each typed value kept with the fields that it is typed in. */
function fieldList(fields: readonly Field[], { none, name, schema, stored, edits, errors, onChange }: Props) {
  const values = edits && "fields" in edits ? edits.values : {};
  if (fields.length === 0) {
    return <span className="text-[12.5px] text-ink-2">{none}</span>;
  }
  return fields.map(field => {
    const onValue = (value: FieldValue) => {
      onChange({ fields, values: { ...values, [field.name]: value } });
    };
    const ofValue = propertySchema(schema, field.name);
    return schemaField({ field, key: name + "/" + field.name, schema: ofValue, values, stored, errors, onValue });
  });
}

/** What the key of the one JSON text ends with. */
const jsonKey = "#json";

const oldNote = (onChange: Props["onChange"]) => (
  <p className="flex flex-wrap items-center gap-2.5 text-[12.5px] text-warn">
    The published task changed since this was typed.
    <ConsoleButton
      small
      onClick={() => {
        onChange(undefined);
      }}
    >
      Drop it for the new fields
    </ConsoleButton>
  </p>
);

interface WholeJson extends Pick<Props, "legend" | "name" | "schema" | "edits" | "stored" | "onChange"> {
  readonly error: string | undefined;
}

/** The one JSON text of the whole object, what is stored until it is edited. */
const wholeJson = ({ legend, name, schema, edits, stored, error, onChange }: WholeJson) => (
  <JsonField
    name={name + jsonKey}
    label={legend}
    schema={schema}
    text={edits && "text" in edits ? edits.text : wholeText(stored)}
    error={error}
    onChange={text => {
      onChange({ text });
    }}
  />
);

interface SchemaField {
  readonly field: Field;
  /** The field's key: the fieldset's key and the field's name. */
  readonly key: string;
  readonly schema: Schema | undefined;
  readonly values: Values;
  readonly stored: Stored;
  readonly errors: Readonly<Record<string, string>>;
  readonly onValue: (value: FieldValue) => void;
}

/** A field labelled by its name in mono, its help under it, showing what is stored until it is edited. */
const schemaField = ({ field, key, schema, values, stored, errors, onValue }: SchemaField) => (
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
      schema={schema}
      value={own(values, field.name) ?? shownValue(field, own(stored, field.name))}
      error={errors[key]}
      onChange={onValue}
    />
  </FormField>
);
