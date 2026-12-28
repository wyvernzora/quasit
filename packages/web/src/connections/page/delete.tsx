import { useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { boundText, deletedText } from "../words.js";
import { connectionHash } from "../../routes/hashes.js";
import { deleteSecret } from "../secret-requests.js";
import { useSay } from "../../controls/toast.js";
import type { ConnectionReads } from "../use-reads.js";
import type { SettingsStore } from "../../settings/use-document.js";
import { goFrom } from "../../workflow/config/save.js";

import { Refused, TasksUnread } from "./delete-banners.js";
import { deleteGate, removeConnection } from "./remove.js";

/**
 * Deleting a connection from its page: refused, with nothing sent, while a task binds one of its tools, and not
 * offered until the tasks are read; else asked first, then written, opening the list with a toast. The server's own
 * refusal takes the banner's place.
 */
export function useConnectionDelete(name: string, settings: SettingsStore, reads: ConnectionReads) {
  const say = useSay();
  const [shown, setShown] = useState<"asked" | { readonly refused: string }>();
  const ask = () => {
    setShown("asked");
  };
  const gate = deleteGate(reads.tasks, name);
  const confirm = () => {
    const { answer } = settings.state;
    if (answer === undefined || settings.state.busy !== undefined) {
      return;
    }
    const at = location.hash;
    void removeConnection(settings.write, deleteSecret, answer, name).then(result => {
      void reads.refresh();
      if ("refused" in result) {
        setShown({ refused: result.refused });
        return;
      }
      goFrom(at, connectionHash());
      say(deletedText(name));
    });
  };
  const banner =
    shown === undefined ? null : typeof shown === "object" ? (
      <Refused text={shown.refused} />
    ) : typeof gate === "string" ? (
      <TasksUnread failed={gate === "failed"} onRetry={() => void reads.tasks.load()} />
    ) : gate.length ? (
      <Refused text={boundText(name, gate)} />
    ) : (
      <div
        role="alertdialog"
        aria-labelledby="connection-delete"
        className="flex flex-wrap items-center gap-2.5 rounded-lg border-[1.5px] border-bad bg-card px-3.5 py-2.5"
      >
        <strong id="connection-delete">
          Delete this connection? No published task uses it. It is removed at once.
        </strong>
        <ConsoleButton look="risk" autoFocus disabled={settings.state.busy !== undefined} onClick={confirm}>
          Delete connection
        </ConsoleButton>
        <ConsoleButton
          onClick={() => {
            setShown(undefined);
          }}
        >
          Keep it
        </ConsoleButton>
      </div>
    );
  return { ask, banner };
}
