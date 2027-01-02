import { useId } from "react";

import { control, FormField, invalid } from "../controls/form.js";

import { setCounts, setText } from "./sets.js";

interface Props {
  /** The field's key, which names its control's ID. */
  readonly name: string;
  /** The set as it is typed, which `typedSet` reads. */
  readonly value: string;
  /** The sets that are there already, "" for the default set. */
  readonly sets: readonly string[];
  readonly error: string | undefined;
  readonly onChange: (set: string) => void;
}

/** The field for the one set of a task or a workflow: one that is there, the default set or the name of a new one. */
export function SetField({ name, value, sets, error, onChange }: Props) {
  const listId = useId();
  return (
    <FormField
      name={name}
      label="Set"
      error={error}
      help="Choose a set or type the name of a new one. Empty is Default."
    >
      <input
        {...invalid(name, error)}
        value={value}
        type="text"
        list={listId}
        placeholder={setText("")}
        autoComplete="off"
        spellCheck={false}
        className={control + " max-w-[420px]"}
        onChange={event => {
          onChange(event.target.value);
        }}
      />
      <datalist id={listId}>
        {setCounts(["", ...sets]).map(({ set }) => (
          <option key={set} value={setText(set)} />
        ))}
      </datalist>
    </FormField>
  );
}
