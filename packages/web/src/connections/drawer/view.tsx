import { useLayoutEffect, useRef } from "react";

import { fieldId } from "../../controls/field-id.js";
import { commandOf } from "../../saved/command.js";
import { useIsChanging } from "../../workflows/change/entry.js";
import type { LiveConnection } from "../entries.js";

import { ConnectionFields } from "./fields.js";
import { drawerButtons, drawerHeading } from "./frame.js";
import { ConnectionTold } from "./told.js";
import { useConnectionSave } from "./use-save.js";

interface Props {
  /** The connection edited, as it was when the drawer was opened; none to add one. */
  readonly opened: LiveConnection | undefined;
  /** Whether the focus starts in the Secret field rather than the first. */
  readonly toSecret: boolean;
  readonly onClose: () => void;
}

/** The drawer as the modal dialog that it is while it is mounted, the focus in the Secret field if that is wanted. */
function useModal(toSecret: boolean) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const shown = dialog.current;
    shown?.showModal();
    if (toSecret) {
      document.getElementById(fieldId("secret"))?.focus();
    }
    return () => {
      shown?.close();
    };
  }, []);
  return dialog;
}

/**
 * The drawer that adds or edits a connection, as the design draws it at the window's right edge: a modal `<dialog>`,
 * so the focus moves into it when it opens, stays there, and goes back to what had it when it closes; Escape, like its
 * close button and Cancel, closes it, except while a save is in flight whose end can still come to be known.
 */
export function ConnectionDrawer({ opened, toSecret, onClose }: Props) {
  const dialog = useModal(toSecret);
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
    <dialog
      ref={dialog}
      aria-labelledby="connection-drawer"
      onCancel={event => {
        event.preventDefault();
        close();
      }}
      onClose={() => {
        if (busy) {
          dialog.current?.showModal();
        } else {
          onClose();
        }
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-[420px] max-w-full flex-col border-0 border-l border-field bg-card p-0 text-foreground shadow-[-12px_0_32px_rgba(20,23,28,.16)] backdrop:bg-transparent open:flex"
    >
      {drawerHeading(opened?.name, close)}
      {drawerForm(saving, busy)}
      {drawerButtons(opened?.name, busy, close, told)}
    </dialog>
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
