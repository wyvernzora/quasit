import { useState } from "react";

import { DialogButton } from "../../controls/dialog.js";
import { useSay } from "../../controls/toast.js";
import { NotKnown } from "../../draft/not-known.js";
import { setHash } from "../../routes/hashes.js";
import { CommandButton } from "../../run/header.js";
import { commandOf } from "../../saved/command.js";
import { useSets } from "../../saved/sets.js";
import { NameField } from "../name-field.js";
import { setNameError } from "../sets.js";

import { RenameDialog, savedWhat } from "./dialog.js";
import { isUnsure, labelAction, saveLabels } from "./save.js";

interface Props {
  readonly set: ReturnType<typeof useSets>[number];
  /** Whether something is in it, or can be for all that is known. */
  readonly isUsed: boolean;
  /** Hears once the set is gone, and the buttons with it. */
  readonly onDeleted: () => void;
}

/** What can be done with the set that the tasks are narrowed to. */
export function SetActions({ set, isUsed, onDeleted }: Props) {
  const command = commandOf(labelAction(set.setId));
  const { isSending, remove } = useDelete(set, onDeleted);
  const isBusy = command.useSnapshot() !== "idle" || isSending;
  return (
    <>
      <DialogButton small dialog={close => <SetDialog set={set} onClose={close} />}>
        Rename set
      </DialogButton>
      {!isUsed && (
        <CommandButton small look="danger" isInert={isBusy} onPress={() => void remove()}>
          Delete set
        </CommandButton>
      )}
      <NotKnown command={command} what={savedWhat} />
    </>
  );
}

/** Deletes at once, as nothing is lost with an empty set, and has the list show all tasks then. */
function useDelete({ setId, name }: Props["set"], onDeleted: () => void) {
  const say = useSay();
  const [isSending, setIsSending] = useState(false);
  const remove = async () => {
    setIsSending(true);
    const ending = await saveLabels(labelAction(setId), [{ op: "deleteSet", setId }]);
    setIsSending(false);
    if (ending === "saved") {
      say("Deleted the set " + name + ".");
      if (location.hash === setHash("tasks", setId)) {
        location.hash = setHash("tasks");
        onDeleted();
      }
    } else if (ending) {
      say(ending.refusal, "info");
    }
  };
  return { isSending, remove };
}

function SetDialog({ set, onClose }: Pick<Props, "set"> & { readonly onClose: () => void }) {
  const say = useSay();
  // What was typed is a change of what its author saw, whatever the set is called since.
  const [{ setId, name: seen }] = useState(set);
  const [name, setName] = useState(seen);
  const error = setNameError(name, setId, useSets());
  const send = async () => {
    const action = labelAction(setId);
    const edits = name !== seen || isUnsure(action) ? [{ op: "renameSet" as const, setId, name }] : [];
    const ending = await saveLabels(action, edits);
    if (ending === "saved" && edits.length > 0) {
      say("The set is called " + name + " now.");
    }
    return ending;
  };
  return (
    <RenameDialog
      title={"Rename set " + seen}
      action={labelAction(setId)}
      isValid={error === undefined}
      {...{ send, onClose }}
    >
      <NameField name="set-name" value={name} error={error} onChange={setName} />
    </RenameDialog>
  );
}
