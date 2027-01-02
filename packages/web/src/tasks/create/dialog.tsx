import { useState } from "react";

import { useSay } from "../../controls/toast.js";
import { tabHash } from "../../routes/hashes.js";
import { kindText } from "../entries.js";
import { NameField } from "../name-field.js";
import { saveLabels } from "../rename/save.js";
import { SaveDialog } from "../save-dialog.js";
import { type SetChoice, typedError } from "../set-choice.js";
import { SetField } from "../set-field.js";

import { created, createdText } from "./created.js";
import { placeErrors, placeName, type Taken, type TaskPlace } from "./name.js";
import { type Kind, kinds, newTask } from "./new.js";

/** The command that creates a task, one after the other, and what it may have done where nobody knows. */
export const createAction = "create-task";
export const createdWhat = "the task was created";

interface Props {
  /** The set that it starts with, null for the default one. */
  readonly setId: string | null;
  readonly taken: Taken;
  readonly onClose: () => void;
}

/** Creates a task and goes to its Code tab, or only says so to whoever closed the dialog meanwhile. */
function useCreate() {
  const say = useSay();
  return async (place: TaskPlace, kind: Kind, isShown: () => boolean) => {
    const taskId = crypto.randomUUID();
    const ending = await saveLabels(createAction, newTask(taskId, place, kind));
    if (ending === "saved" && isShown()) {
      created(taskId);
      location.hash = tabHash(taskId, "code");
    } else if (ending === "saved") {
      say(createdText(placeName(place)), "draft");
    }
    return ending;
  };
}

/** Asks for a new task's name, set and kind. The name's error shows once something was typed; until then Create is just off. */
export function NewTaskDialog({ setId, taken, onClose }: Props) {
  const create = useCreate();
  const [typedName, setName] = useState<string>();
  const [set, setSet] = useState<SetChoice>({ setId });
  const [kind, setKind] = useState<Kind>("typescript");
  const place = { name: typedName ?? "", set };
  const errors = placeErrors(place, taken);
  return (
    <SaveDialog
      title="New task"
      look="draft"
      label="Create in draft"
      action={createAction}
      what={createdWhat}
      isValid={errors.name === undefined && errors.set === undefined}
      send={isShown => create(place, kind, isShown)}
      onClose={onClose}
    >
      <NameField
        name="new-task-name"
        value={place.name}
        error={typedName === undefined ? undefined : errors.name}
        onChange={setName}
      />
      <SetField name="new-task-set" value={set} error={typedError(set)} onChange={setSet} />
      {kindField(kind, setKind)}
    </SaveDialog>
  );
}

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
