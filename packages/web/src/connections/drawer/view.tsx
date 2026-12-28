import { useLayoutEffect, useRef } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { otherUsers } from "../entries.js";
import { fieldId } from "../../controls/field-id.js";
import { FieldError } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import type { ConnectionReads } from "../use-reads.js";
import type { SettingsStore } from "../../settings/use-document.js";

import { useConnectionSave } from "./use-save.js";
import { closer } from "./place.js";
import { ConnectionFields } from "./fields.js";

interface Props {
  /** The connection edited; none to add one. */
  readonly editing: string | undefined;
  /** Whether the focus starts in the Secret field rather than the first. */
  readonly toSecret: boolean;
  readonly settings: SettingsStore;
  readonly reads: ConnectionReads;
  readonly onClose: () => void;
}

/**
 * The drawer that adds or edits a connection, as the design draws it at the window's right edge: a modal `<dialog>`,
 * so the focus moves into it when it opens, stays there, and goes back to what had it when it closes; Escape, like its
 * close button and Cancel, closes it, except while a save is in flight. Its form is disabled while writes are.
 */
export function ConnectionDrawer({ editing, toSecret, settings, reads, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useConnectionSave(settings, reads, editing, onClose);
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
  const close = closer(saving.saving, onClose);
  const { opened } = saving;
  const secret = opened?.entry.auth?.secret;
  const shared = opened && secret !== undefined ? otherUsers(settings.state.answer?.settings, opened.name, secret) : [];
  return (
    <dialog
      ref={dialog}
      aria-labelledby="connection-drawer"
      onCancel={event => {
        event.preventDefault();
        close();
      }}
      onClose={() => {
        if (saving.saving) {
          dialog.current?.showModal();
        } else {
          onClose();
        }
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-[420px] max-w-full flex-col border-0 border-l border-field bg-card p-0 text-foreground shadow-[-12px_0_32px_rgba(20,23,28,.16)] backdrop:bg-transparent open:flex"
    >
      <div className="flex items-center gap-2 border-b border-hairline px-4 py-3.5">
        <h2 id="connection-drawer" className="text-[16px] font-bold">
          {editing === undefined ? "Add connection" : "Edit " + editing}
        </h2>
        <span className="flex-1" />
        <ConsoleButton small aria-label="Close panel" onClick={close}>
          <Icon name="x" />
        </ConsoleButton>
      </div>
      <form
        id="connection-form"
        noValidate
        onSubmit={event => {
          event.preventDefault();
          saving.save();
        }}
        className="flex min-h-0 flex-1 flex-col overflow-auto px-4 py-3.5"
      >
        <fieldset disabled={saving.busy} className="m-0 flex flex-col gap-3.5 border-0 p-0">
          <ConnectionFields
            form={saving.form}
            onForm={saving.setForm}
            errors={saving.errors}
            editing={opened && { name: opened.name, secret, shared }}
            secrets={reads.secrets.data}
          />
        </fieldset>
      </form>
      <div className="flex flex-wrap items-center gap-2 border-t border-hairline px-4 py-3">
        <ConsoleButton look="now" type="submit" form="connection-form" disabled={saving.busy}>
          <Icon name="now" />
          {editing === undefined ? "Add" : "Save"}, applies now
        </ConsoleButton>
        <ConsoleButton onClick={close}>Cancel</ConsoleButton>
        {saving.refused !== undefined && <FieldError>{saving.refused}</FieldError>}
      </div>
    </dialog>
  );
}
