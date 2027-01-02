import { type ReactNode, useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { FormDialog } from "../../controls/dialog.js";
import { Icon } from "../../controls/icon.js";
import { kindText } from "../entries.js";
import { NameField } from "../name-field.js";
import { type SetChoice, typedError } from "../set-choice.js";
import { SetField } from "../set-field.js";

import { type Kind, kinds } from "./new.js";
import { placeErrors, type Taken, type TaskPlace } from "./name.js";

interface Props {
  /** The set that it starts with, null for the default one. */
  readonly setId: string | null;
  readonly taken: Taken;
  /** Why no task can be created now, if none can: what was typed waits in the dialog. */
  readonly waiting: ReactNode;
  readonly onCreate: (place: TaskPlace, kind: Kind) => void;
  /** Hears of the dialog closed, by Escape too. */
  readonly onClose: () => void;
}

/** What is typed of the name and the set of a new task. */
function useTyped(setId: string | null, taken: Taken) {
  const [name, setName] = useState<string>();
  const [set, setSet] = useState<SetChoice>({ setId });
  const place = { name: name ?? "", set };
  const errors = placeErrors(place, taken);
  const isValid = errors.name === undefined && errors.set === undefined;
  return { name, place, errors, isValid, setName, setSet };
}

/** Asks for a new task's name, set and kind. The name's error shows once something was typed; until then Create is just off. */
export function NewTaskDialog({ setId, taken, waiting, onCreate, onClose }: Props) {
  const typed = useTyped(setId, taken);
  const [kind, setKind] = useState<Kind>("typescript");
  const isOff = !typed.isValid || Boolean(waiting);
  return (
    <FormDialog
      title="New task"
      className="border-[1.5px] border-dashed border-draft"
      onClose={onClose}
      onSubmit={() => {
        if (!isOff) {
          onCreate(typed.place, kind);
        }
      }}
    >
      <NameField
        name="new-task-name"
        value={typed.name ?? ""}
        error={typed.name === undefined ? undefined : typed.errors.name}
        onChange={typed.setName}
      />
      {setField(typed)}
      {kindField(kind, setKind)}
      {waiting}
      {buttons(isOff, onClose)}
    </FormDialog>
  );
}

const setField = ({ place, setSet }: ReturnType<typeof useTyped>) => (
  <SetField name="new-task-set" value={place.set} error={typedError(place.set)} onChange={setSet} />
);

const kindField = (kind: Kind, onKind: (kind: Kind) => void) => (
  <fieldset className="m-0 flex gap-4 border-0 p-0">
    <legend className="mb-1.5 px-0.5 font-semibold">Kind</legend>
    {kinds.map(each => (
      <label key={each} className="flex items-center gap-1.5">
        <input
          type="radio"
          name="kind"
          checked={kind === each}
          onChange={() => {
            onKind(each);
          }}
        />
        {kindText(each)}
      </label>
    ))}
  </fieldset>
);

const buttons = (off: boolean, onCancel: () => void) => (
  <div className="flex gap-2">
    <ConsoleButton type="submit" look="draft" disabled={off}>
      <Icon name="draft" />
      Create in draft
    </ConsoleButton>
    <ConsoleButton type="button" onClick={onCancel}>
      Cancel
    </ConsoleButton>
  </div>
);
