import { useState } from "react";

import { boundText, deletedText } from "../words.js";
import { connectionHash } from "../../routes/hashes.js";
import { deleteSecret } from "../secret-requests.js";
import { useSay } from "../../controls/toast.js";
import type { ConnectionReads } from "../use-reads.js";
import type { SettingsStore } from "../../settings/use-document.js";
import { goFrom } from "../../workflow/config/save.js";

import { deleteQuestion, Refused, TasksUnread } from "./delete-banners.js";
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
    const from = location.hash;
    void removeConnection(settings.write, deleteSecret, answer, name).then(result => {
      void reads.refresh();
      if ("refused" in result) {
        setShown({ refused: result.refused });
        return;
      }
      goFrom(from, connectionHash());
      say(deletedText(name));
    });
  };
  const banner =
    shown === undefined
      ? null
      : deleteBanner({
          shown,
          name,
          gate,
          reads,
          settings,
          confirm,
          onKeep: () => {
            setShown(undefined);
          },
        });
  return { ask, banner };
}

/** What the delete banner shows once Delete was pressed, and what its buttons do. */
interface BannerContext {
  readonly shown: "asked" | { readonly refused: string };
  readonly name: string;
  readonly gate: ReturnType<typeof deleteGate>;
  readonly reads: ConnectionReads;
  readonly settings: SettingsStore;
  readonly confirm: () => void;
  readonly onKeep: () => void;
}

/** The server's refusal, the tasks not read yet, the tasks that bind the connection, or the question. */
function deleteBanner({ shown, name, gate, reads, settings, confirm, onKeep }: BannerContext) {
  if (typeof shown === "object") {
    return <Refused text={shown.refused} />;
  }
  if (typeof gate === "string") {
    return <TasksUnread failed={gate === "failed"} onRetry={() => void reads.tasks.load()} />;
  }
  if (gate.length) {
    return <Refused text={boundText(name, gate)} />;
  }
  return deleteQuestion(settings.state.busy !== undefined, confirm, onKeep);
}
