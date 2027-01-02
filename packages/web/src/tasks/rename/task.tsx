import { useState } from "react";

import { DialogButton } from "../../controls/dialog.js";
import { useSay } from "../../controls/toast.js";
import { NotKnown } from "../../draft/not-known.js";
import { commandOf } from "../../saved/command.js";
import type { Members, NamedTask } from "../../saved/members.js";
import { NameField } from "../name-field.js";
import { type SetChoice, typedError } from "../set-choice.js";
import { SetField } from "../set-field.js";
import { shortName } from "../sets.js";

import { RenameDialog, savedWhat } from "./dialog.js";
import { labelAction, placeEdits, placeErrorsOf, placeText, saveLabels } from "./save.js";

interface Props {
  readonly task: NamedTask;
  /** The tasks of the draft. */
  readonly tasks: Members["tasks"];
}

/** The button of a task's page that gives it another name or another set. */
export const RenameTask = ({ task, tasks }: Props) => (
  <>
    <NotKnown command={commandOf(labelAction(task.taskId))} what={savedWhat} />
    <DialogButton dialog={close => <TaskDialog task={task} tasks={tasks} onClose={close} />}>Rename</DialogButton>
  </>
);

function TaskDialog({ task, tasks, onClose }: Props & { readonly onClose: () => void }) {
  const say = useSay();
  // What was typed is a change of what its author saw, whatever the task is called since.
  const [seen] = useState(task);
  const [name, setName] = useState(shortName(seen.name));
  const [set, setSet] = useState<SetChoice>({ setId: seen.setId });
  const { taskId } = seen;
  const errors = placeErrorsOf(taskId, { name, set }, tasks);
  const send = async () => {
    const edits = placeEdits(seen, { name, set });
    const ending = await saveLabels(labelAction(taskId), edits);
    if (ending === "saved" && edits.length > 0) {
      say(placeText(edits, { name, set }));
    }
    return ending;
  };
  return (
    <RenameDialog
      title={"Rename task " + shortName(seen.name)}
      action={labelAction(taskId)}
      isValid={errors.name === undefined && errors.set === undefined}
      {...{ send, onClose }}
    >
      <NameField name="task-name" value={name} error={errors.name} onChange={setName} />
      <SetField name="task-set" value={set} error={typedError(set)} onChange={setSet} />
    </RenameDialog>
  );
}
