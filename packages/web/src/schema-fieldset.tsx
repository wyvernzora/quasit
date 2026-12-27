import { type Edits, own, shownValue, type Stored, wholeText } from "./field-values.js";
import { FieldError, Fieldset, fieldId, FormField } from "./form-controls.js";
import { JsonText, SchemaControl } from "./schema-control.js";
import type { Field } from "./schema-fields.js";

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
  if (fields?.length === 0 && none === undefined) return null;
  const values = typeof edits === "string" ? {} : edits;
  return (
    <Fieldset legend={legend} id={fieldId(name)} tabIndex={-1}>
      <span className="text-[12.5px] text-ink-2">{fields ? lead : whole}</span>
      {errors[name] !== undefined && <FieldError>{errors[name]}</FieldError>}
      {fields === undefined && (
        <JsonText
          name={name + "#json"}
          value={typeof edits === "string" ? edits : wholeText(stored)}
          error={errors[name]}
          onChange={onChange}
        />
      )}
      {fields?.length === 0 && <span className="text-[12.5px] text-ink-2">{none}</span>}
      {fields?.map(field => {
        const key = name + "/" + field.name;
        return (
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
      })}
    </Fieldset>
  );
}
