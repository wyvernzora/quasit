import { type FieldValue, type Values } from "./field-values.js";
import { control, FieldError, Fieldset, fieldId, FormField, invalid } from "./form-controls.js";
import type { Field } from "./workflow-schema.js";

interface ControlProps {
  readonly field: Field;
  /** The field's key: the fieldset's key and the field's name. */
  readonly name: string;
  readonly value: FieldValue;
  readonly error: string | undefined;
  readonly onChange: (value: FieldValue) => void;
}

/** A field's control: a select of its choices, a number, a checkbox, or a text, mono for JSON. */
function Control({ field, name, value, error, onChange }: ControlProps) {
  const aria = invalid(name, error);
  if (typeof value === "boolean")
    return (
      <input
        {...aria}
        type="checkbox"
        className="size-[18px]"
        checked={value}
        onChange={event => {
          onChange(event.target.checked);
        }}
      />
    );
  const change = (event: { target: { value: string } }) => {
    onChange(event.target.value);
  };
  if (field.kind === "enum")
    return (
      <select {...aria} className={control + " max-w-[260px]"} value={value} onChange={change}>
        {(field.optional || value === "") && <option value="">—</option>}
        {field.options.map(option => (
          <option key={option}>{option}</option>
        ))}
      </select>
    );
  const kind =
    field.kind === "number"
      ? "max-w-[160px]"
      : field.kind === "json"
        ? "max-w-[360px] font-mono text-[12.5px]"
        : "max-w-[360px]";
  return (
    <input
      {...aria}
      type={field.kind === "number" ? "number" : "text"}
      className={control + " " + kind}
      value={value}
      onChange={change}
    />
  );
}

interface Props {
  readonly legend: string;
  readonly lead: string;
  /** What the fieldset says when it has no fields, or nothing to leave it out. */
  readonly none?: string;
  /** The fieldset's key, `input` or `with`, under which its fields' errors are. */
  readonly name: string;
  readonly fields: readonly Field[];
  readonly values: Values;
  readonly errors: Readonly<Record<string, string>>;
  readonly onChange: (values: Values) => void;
}

/** A fieldset made from a schema: one field per property, labelled by its name in mono, its help under it. */
export function SchemaFieldset({ legend, lead, none, name, fields, values, errors, onChange }: Props) {
  if (fields.length === 0 && none === undefined) return null;
  return (
    <Fieldset legend={legend} id={fieldId(name)} tabIndex={-1}>
      <span className="text-[12.5px] text-ink-2">{lead}</span>
      {errors[name] !== undefined && <FieldError>{errors[name]}</FieldError>}
      {fields.length === 0 && <span className="text-[12.5px] text-ink-2">{none}</span>}
      {fields.map(field => {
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
            <Control
              field={field}
              name={key}
              value={values[field.name] ?? (field.kind === "boolean" ? false : "")}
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
