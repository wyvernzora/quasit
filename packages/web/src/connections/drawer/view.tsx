import type { ReactNode } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { Drawer } from "../../controls/drawer.js";
import { Icon } from "../../controls/icon.js";
import { commandOf } from "../../saved/command.js";
import { useIsChanging } from "../../automations/change/entry.js";
import type { LiveConnection } from "../entries.js";

import { ConnectionFields } from "./fields.js";
import { ConnectionTold } from "./told.js";
import { useConnectionSave } from "./use-save.js";

interface Props {
  /** The connection edited, as it was when the drawer was opened; none to add one. */
  readonly opened: LiveConnection | undefined;
  /** Whether the focus starts in the Secret field rather than the first. */
  readonly toSecret: boolean;
  readonly onClose: () => void;
}

/**
 * The drawer that adds or edits a connection. Escape, like its close button and Cancel, closes it, except while a save
 * is in flight whose end can still come to be known.
 */
export function ConnectionDrawer({ opened, toSecret, onClose }: Props) {
  const saving = useConnectionSave(opened, onClose);
  const { form, end, action, load } = saving;
  const busy = useIsChanging(action);
  const close = () => {
    if (!busy || commandOf(action).state() === "unknown") {
      onClose();
    }
  };
  const told = <ConnectionTold {...{ end, form, opened: saving.opened, action }} onLoad={load} />;
  return (
    <Drawer
      title={opened ? "Edit " + opened.name : "Add connection"}
      focus={toSecret ? "secret" : undefined}
      isHeld={busy}
      onClose={close}
    >
      {drawerForm(saving, busy)}
      {drawerButtons(opened?.name, busy, close, told)}
    </Drawer>
  );
}

/** The form, disabled while it is saved. */
function drawerForm({ form, setForm, end, opened, save }: ReturnType<typeof useConnectionSave>, busy: boolean) {
  return (
    <form
      id="connection-form"
      noValidate
      onSubmit={event => {
        event.preventDefault();
        save();
      }}
      className="flex min-h-0 flex-1 flex-col overflow-auto px-4 py-3.5"
    >
      <fieldset disabled={busy} className="m-0 flex flex-col gap-3.5 border-0 p-0">
        <ConnectionFields form={form} onForm={setForm} errors={end.errors} opened={opened} />
      </fieldset>
    </form>
  );
}

/** Add or Save, Cancel, and by them `told`, what came of the last attempt. */
function drawerButtons(editing: string | undefined, busy: boolean, close: () => void, told: ReactNode) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-hairline px-4 py-3">
      <ConsoleButton look="now" type="submit" form="connection-form" disabled={busy}>
        <Icon name="now" />
        {editing === undefined ? "Add" : "Save"}, applies now
      </ConsoleButton>
      <ConsoleButton onClick={close}>Cancel</ConsoleButton>
      {told}
    </div>
  );
}
