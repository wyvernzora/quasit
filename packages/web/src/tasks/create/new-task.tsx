import { useEffect, useRef, useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { useSay } from "../../controls/toast.js";
import { NotKnown } from "../../draft/not-known.js";
import { inTurn, saveToDraft } from "../../draft/save.js";
import { tabHash } from "../../routes/hashes.js";
import { commandOf } from "../../saved/command.js";
import { createStore } from "../../saved/store.js";

import { created, createdText, refusedCreation } from "./created.js";
import { NewTaskDialog } from "./dialog.js";
import type { Taken } from "./name.js";
import { type Kind, newTask } from "./new.js";

const action = "create-task";

/** Whether a task is being created, until it is known or given up what came of that. */
const { store: creating, set: setCreating } = createStore(false);

/** Whether the dialog is open, which it is no more once the address is another. */
function useOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // The list stays mounted under a task's page, where an open dialog would be unseen and still take every click.
    const close = () => {
      setOpen(false);
    };
    addEventListener("hashchange", close);
    return () => {
      removeEventListener("hashchange", close);
    };
  }, []);
  return [open, setOpen] as const;
}

/** The list's action that creates a task, at first in the set that the list is narrowed to, with its dialog. */
export function NewTask({ set, taken }: { readonly set: string; readonly taken: Taken }) {
  const [open, setOpen] = useOpen();
  const button = useRef<HTMLButtonElement>(null);
  const onCreate = useCreate();
  const isCreating = creating.useSnapshot();
  return (
    <>
      <NotKnown command={commandOf(action)} what="the task was created" />
      <ConsoleButton
        ref={button}
        look="draft"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
      >
        <Icon name="draft" />
        New task
      </ConsoleButton>
      {open && (
        <NewTaskDialog
          set={set}
          taken={taken}
          waiting={isCreating && <Waiting />}
          onCreate={(task, kind) => void onCreate(task, kind)}
          onClose={() => {
            setOpen(false);
            // Not every browser gave the button the focus when it was clicked, for the dialog to give back.
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}

/** Why no other task can be created now, with what ends that, since nothing behind a dialog can be clicked. */
const Waiting = () => (
  <>
    <Help role="status">The task before this one is still being created.</Help>
    <NotKnown command={commandOf(action)} what="it was created" />
  </>
);

/**
 * Creates a task and goes to its Code tab, or only says so to whoever left the list meanwhile; or says why the draft
 * does not hold it.
 */
function useCreate() {
  const say = useSay();
  return async (task: string, kind: Kind) => {
    const from = location.hash;
    setCreating(true);
    const saved = await inTurn(action, () =>
      saveToDraft(action, { edits: [newTask(task, kind)], versions: [], reads: [], absentNames: [task] }),
    );
    setCreating(false);
    if (saved?.state === "refused") {
      say(refusedCreation(task, saved.error), "info");
    }
    const taskId = saved?.state === "completed" ? saved.answer.result.tasks[0]?.taskId : undefined;
    if (taskId === undefined) {
      return;
    }
    // Another dialog can be open by now, which would close with what was typed into it.
    if (location.hash === from && document.querySelector("dialog[open]") === null) {
      created(task);
      location.hash = tabHash(taskId, "code");
    } else {
      say(createdText(task), "draft");
    }
  };
}
