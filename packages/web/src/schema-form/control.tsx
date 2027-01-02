import { Chip } from "../controls/chip.js";
import { control, invalid } from "../controls/form.js";

import type { FieldValue } from "./values.js";
import { optionLabel } from "./field-kind.js";
import type { Field } from "./fields.js";

/** A JSON text, mono, as tall as what it holds up to twelve lines. */
export function JsonText(props: {
  readonly name: string;
  readonly value: string;
  readonly error: string | undefined;
  readonly onChange: (value: string) => void;
}) {
  const lines = props.value.split("\n").length;
  return (
    <textarea
      {...invalid(props.name, props.error)}
      className={control + " max-w-[560px] py-1.5 font-mono text-[12.5px]"}
      rows={Math.min(Math.max(lines, 2), 12)}
      spellCheck={false}
      value={props.value}
      onChange={event => {
        props.onChange(event.target.value);
      }}
    />
  );
}

interface Props {
  readonly field: Field;
  /** The field's key: the fieldset's key and the field's name. */
  readonly name: string;
  readonly value: FieldValue;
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
export function SchemaControl({ field, name, value, error, onChange }: Props) {
  const aria = invalid(name, error);
  if (typeof value === "boolean") {
    return checkbox(aria, value, onChange);
  }
  if (field.kind === "raw") {
    return <JsonText name={name} value={value} error={error} onChange={onChange} />;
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
