import { type ReactNode, useId } from "react";

import { ConsoleButton } from "../../../controls/button.js";
import { Drawer } from "../../../controls/drawer.js";
import { Icon } from "../../../controls/icon.js";
import { commandOf } from "../../../saved/command.js";
import { useIsChanging } from "../../../automations/change/entry.js";

interface Props {
  readonly title: string;
  /** The key of the field that has the focus at first, if not the close button. */
  readonly focus?: string | undefined;
  /** What the form is saved over, if it is not new, and the command that saves it. */
  readonly saving: { readonly opened: unknown; readonly action: string; readonly save: () => void };
  /** What came of the last attempt that no field holds. */
  readonly told: ReactNode;
  /** What stands after the buttons, such as one that removes the entry. */
  readonly more?: ReactNode;
  readonly onClose: () => void;
  /** The fields, disabled while the form is saved. */
  readonly children: ReactNode;
}

/**
 * The drawer that adds or edits an entry of the settings. Escape, like its close button and Cancel, closes it, except
 * while a save is in flight whose end can still come to be known.
 */
export function EntryDrawer({ title, focus, saving: { opened, action, save }, told, more, onClose, children }: Props) {
  const form = useId();
  const busy = useIsChanging(action);
  const close = () => {
    if (!busy || commandOf(action).state() === "unknown") {
      onClose();
    }
  };
  return (
    <Drawer title={title} focus={focus} isHeld={busy} onClose={close}>
      <form
        id={form}
        noValidate
        onSubmit={event => {
          event.preventDefault();
          save();
        }}
        className="flex min-h-0 flex-1 flex-col overflow-auto px-4 py-3.5"
      >
        <fieldset disabled={busy} className="m-0 flex flex-col gap-3.5 border-0 p-0">
          {children}
        </fieldset>
      </form>
      <div className="flex flex-wrap items-center gap-2 border-t border-hairline px-4 py-3">
        <ConsoleButton look="now" type="submit" form={form} disabled={busy}>
          <Icon name="now" />
          {opened === undefined ? "Add" : "Save"}, applies now
        </ConsoleButton>
        <ConsoleButton onClick={close}>Cancel</ConsoleButton>
        {more}
        {told}
      </div>
    </Drawer>
  );
}
