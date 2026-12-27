import { useState } from "react";

import { DeleteConfirm } from "./config-delete.js";
import { ConsoleButton } from "./console-button.js";
import { FieldError } from "./form-controls.js";
import { Icon } from "./icon.js";
import { copyHash } from "./route.js";
import type { Workflow } from "./settings.js";
import { useSay } from "./toast.js";
import type { SettingsStore } from "./use-settings.js";

interface Props {
  /** The workflow saved, none for a new one, which has no Duplicate or Delete. */
  readonly base: Workflow | undefined;
  readonly settings: SettingsStore;
  /** The line beside the button after a save. */
  readonly saved: string | undefined;
  /** A refusal no field holds, or a failure. */
  readonly refused: string | undefined;
  readonly onSave: () => void;
}

/** The form's buttons: save, then for a saved workflow Duplicate, and Delete, which asks before it deletes. */
export function ConfigFooter({ base, settings, saved, refused, onSave }: Props) {
  const say = useSay();
  const [confirm, setConfirm] = useState(false);
  const [failed, setFailed] = useState<string>();
  const line = failed ?? refused;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <ConsoleButton look="now" disabled={settings.state.busy !== undefined} onClick={onSave}>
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
