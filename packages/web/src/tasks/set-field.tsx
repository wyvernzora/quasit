import { control, FormField, invalid } from "../controls/form.js";
import { useSets } from "../saved/sets.js";

import type { SetChoice } from "./set-choice.js";
import { setRows, setText } from "./sets.js";

interface Props {
  /** The field's key, which names the ID of the control that is at fault if the set is. */
  readonly name: string;
  readonly value: SetChoice;
  readonly error: string | undefined;
  readonly onChange: (set: SetChoice) => void;
}

/** What the option for a new set has in place of an ID, none of which has a slash. */
const newOption = "/new";

const look = control + " w-full max-w-[420px]";

/**
 * The field for the one set of a task or an automation: one that is there, the default one or a new one by its name.
 */
export function SetField({ name, value, error, onChange }: Props) {
  const isNew = "newName" in value;
  const choiceKey = isNew ? name + "-choice" : name;
  const choiceFault = isNew ? undefined : error;
  return (
    <>
      <FormField name={choiceKey} label="Set" error={choiceFault}>
        <select
          {...invalid(choiceKey, choiceFault)}
          className={look}
          value={isNew ? newOption : (value.setId ?? "")}
          onChange={({ target }) => {
            onChange(target.value === newOption ? { newName: "" } : { setId: target.value || null });
          }}
        >
          <SetOptions chosen={isNew ? null : value.setId} />
          <option value={newOption}>New set…</option>
        </select>
      </FormField>
      {isNew && (
        <FormField name={name} label="Name of the new set" error={error}>
          <input
            {...invalid(name, error)}
            value={value.newName}
            type="text"
            autoComplete="off"
            spellCheck={false}
            className={look}
            onChange={event => {
              onChange({ newName: event.target.value });
            }}
          />
        </FormField>
      )}
    </>
  );
}

/** The sets that are there, and the chosen one also once it is gone, since a list would show another in its place. */
function SetOptions({ chosen }: { readonly chosen: string | null }) {
  const rows = setRows([], useSets());
  return (
    <>
      {rows.map(({ setId, name }) => (
        <option key={setId ?? ""} value={setId ?? ""}>
          {setText(name)}
        </option>
      ))}
      {rows.every(({ setId }) => setId !== chosen) && <option value={chosen ?? ""}>A set that was deleted</option>}
    </>
  );
}
