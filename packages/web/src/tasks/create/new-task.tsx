import { DialogButton } from "../../controls/dialog.js";
import { Icon } from "../../controls/icon.js";
import { NotKnown } from "../../draft/not-known.js";
import { commandOf } from "../../saved/command.js";

import { createAction, createdWhat, NewTaskDialog } from "./dialog.js";
import type { Taken } from "./name.js";

/** The list's action that creates a task, at first in the set that the list is narrowed to, with its dialog. */
export const NewTask = ({ setId, taken }: { readonly setId: string | null; readonly taken: Taken }) => (
  <>
    <NotKnown command={commandOf(createAction)} what={createdWhat} />
    <DialogButton look="draft" dialog={close => <NewTaskDialog {...{ setId, taken }} onClose={close} />}>
      <Icon name="draft" />
      New task
    </DialogButton>
  </>
);
