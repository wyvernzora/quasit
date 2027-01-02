import { control, FormField, invalid } from "../controls/form.js";

interface Props {
  /** The field's key, which names its control's ID. */
  readonly name: string;
  readonly value: string;
  readonly error: string | undefined;
  readonly onChange: (value: string) => void;
}

/** The field for the name of a task or of a set, the first of its dialog. */
export const NameField = ({ name, value, error, onChange }: Props) => (
  <FormField name={name} label="Name" error={error}>
    <input
      {...invalid(name, error)}
      type="text"
      name="name"
      autoFocus
      autoComplete="off"
      spellCheck={false}
      className={control}
      value={value}
      onChange={event => {
        onChange(event.target.value);
      }}
    />
  </FormField>
);
