import { Chip } from "../controls/chip.js";
import { control, invalid } from "../controls/form.js";
import { JsonField } from "../json/field.js";
import type { Schema } from "../json/served-schema.js";

import type { FieldValue } from "./values.js";
import { optionLabel } from "./field-kind.js";
import type { Field } from "./fields.js";

interface Props {
  readonly field: Field;
  /** The field's key: the fieldset's key and the field's name. */
  readonly name: string;
  readonly value: FieldValue;
  /** Of the values that it takes, for one that is a JSON text. */
  readonly schema: Schema | undefined;
  readonly error: string | undefined;
  readonly onChange: (value: FieldValue) => void;
}

interface TextProps extends Pick<Props, "field"> {
  readonly aria: ReturnType<typeof invalid>;
  readonly value: string;
  readonly onChange: (event: { target: { value: string } }) => void;
}

/** A number or a text. One that the schema requires may be empty, which is marked, as nobody may have meant it. */
function TextInput({ field, aria, value, onChange }: TextProps) {
  const isEmpty = field.kind === "text" && !field.optional && value === "";
  const emptyId = "empty-" + aria.id;
  return (
    <span className="flex items-center gap-2">
      <input
        {...(isEmpty && { "aria-describedby": emptyId })}
        {...aria}
        // One of the type "number" shows what is no number and tells that it is empty.
        type="text"
        className={control + " w-full " + (field.kind === "number" ? "max-w-[160px]" : "max-w-[360px]")}
        value={value}
        onChange={onChange}
      />
      {isEmpty && (
        <span id={emptyId}>
          <Chip tone="warn">Empty</Chip>
        </span>
      )}
    </span>
  );
}

/** A field's control: a select of its enum's members by their index, a number, a checkbox, a text, or a JSON text. */
export function SchemaControl({ field, name, value, schema, error, onChange }: Props) {
  const aria = invalid(name, error);
  if (typeof value === "boolean") {
    return checkbox(aria, value, onChange);
  }
  if (field.kind === "raw") {
    return <JsonField {...{ name, schema, error, onChange }} label={field.name} text={value} />;
  }
  const change = (event: { target: { value: string } }) => {
    onChange(event.target.value);
  };
  if (field.kind === "enum") {
    return (
      <select {...aria} className={control + " max-w-[260px]"} value={value} onChange={change}>
        {(field.optional || value === "") && <option value="">—</option>}
        {field.options.map((option, index) => (
          <option key={index} value={String(index)}>
            {optionLabel(option)}
          </option>
        ))}
      </select>
    );
  }
  return <TextInput field={field} aria={aria} value={value} onChange={change} />;
}

const checkbox = (aria: ReturnType<typeof invalid>, value: boolean, onChange: (value: FieldValue) => void) => (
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
