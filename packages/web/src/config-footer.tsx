import { useState } from "react";

import { DeleteConfirm } from "./config-delete.js";
import { ConsoleButton } from "./console-button.js";
import { FieldError } from "./form-controls.js";
import { Icon } from "./icon.js";
import { copyHash } from "./route.js";
import type { Workflow } from "./settings.js";
import { useSay } from "./toast.js";
import { ConflictNote } from "./conflict-note.js";
import type { FormSave } from "./use-form-save.js";
import type { SettingsStore } from "./use-settings.js";

interface Props {
  /** The workflow saved, none for a new one, which has no Duplicate or Delete. */
  readonly base: Workflow | undefined;
  /** The workflow's name as stored. */
  readonly name: string;
  readonly settings: SettingsStore;
  /** What came of saving: the line beside the button, a refusal no field holds, or a conflict. */
  readonly saving: FormSave;
}

/**
 * The form's buttons: save, then for a saved workflow Duplicate, and Delete, which asks before it deletes; under
 * them a refusal, or that the workflow changed on the server, with a button that loads the server's version.
 */
export function ConfigFooter({ base, name, settings, saving }: Props) {
  const say = useSay();
  const [confirm, setConfirm] = useState(false);
  const [failed, setFailed] = useState<string>();
  const { saved, refused, conflict } = saving;
  const line = failed ?? refused;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <ConsoleButton look="now" disabled={settings.state.busy !== undefined} onClick={saving.save}>
          <Icon name="now" />
          {base ? "Save" : "Create workflow"}, applies now
        </ConsoleButton>
        {saved !== undefined && (
          <span className="flex items-center gap-1.5 font-semibold text-ok">
            <Icon name="ok" />
            {saved}
          </span>
        )}
        <span className="flex-1" />
        {base && (
          <>
            <ConsoleButton
              onClick={() => {
                location.hash = copyHash(base.id);
                say("Copy of " + base.name + " ready. It is not saved yet.", "info");
              }}
            >
              Duplicate
            </ConsoleButton>
            <ConsoleButton
              look="danger"
              onClick={() => {
                setConfirm(true);
              }}
            >
              Delete
            </ConsoleButton>
          </>
        )}
      </div>
      {line !== undefined && <FieldError>{line}</FieldError>}
      {conflict && <ConflictNote name={name} conflict={conflict} onLoad={saving.load} />}
      {base && confirm && (
        <DeleteConfirm
          workflow={base}
          settings={settings}
          onFailed={setFailed}
          onKeep={() => {
            setConfirm(false);
          }}
        />
      )}
    </>
  );
}
