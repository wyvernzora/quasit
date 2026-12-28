import { useState } from "react";

import { describe, type FilesAnswer, post } from "../api/client.js";

import type { Sent } from "./overlay.js";

interface Props {
  readonly files: FilesAnswer | undefined;
  /** The changes to save, or nothing when nothing changed. */
  readonly overlay: Sent | undefined;
  /** Why a save cannot be asked for now, if it cannot. */
  readonly blocked: string | undefined;
  /** Called once the server has written the changes, with the files it answered and the changes it wrote. */
  readonly onSaved: (files: FilesAnswer, saved: Sent) => void;
}

/** `POST /files` with the overlay, which writes it into the server's working tree. Disabled, saying why, when it cannot. */
export function SavePanel({ files, overlay, blocked, onSaved }: Props) {
  const [state, setState] = useState<{ saving?: boolean; error?: string }>({});
  const off = !files?.save
    ? "The server was started without --save"
    : (blocked ?? (overlay ? undefined : "No changes to save"));
  const save = () => {
    if (!overlay) {
      return;
    }
    setState({ saving: true });
    post<FilesAnswer>("/files", { overlay }).then(
      answer => {
        setState({});
        onSaved(answer, overlay);
      },
      (error: unknown) => {
        setState({ error: describe(error) });
      },
    );
  };
  return (
    <section className="save">
      <button onClick={save} disabled={off !== undefined || state.saving === true}>
        {state.saving ? "Saving" : "Save to the working tree"}
      </button>
      {off && <p className="note">{off}</p>}
      {state.error && <p className="error">{state.error}</p>}
    </section>
  );
}
