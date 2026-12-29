import { useEffect, useRef, useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { useSay } from "../../controls/toast.js";
import { createFiles, useDraftState } from "../../draft/store.js";
import { codeHash } from "../../routes/hashes.js";
import { useWorkingTasks } from "../working.js";

import { created, createdText, refusedCreation } from "./created.js";
import { NewTaskDialog } from "./dialog.js";
import { type Kind, newFiles } from "./files.js";
import { fullName, newTaskLabel, type Taken, takenIn } from "./name.js";

/** The list's action that creates a task in the set it is narrowed to, where the draft can take one. */
export function NewTask({ set }: { readonly set: string }) {
  const taken = takenIn(set, useDraftState(), useWorkingTasks());
  return taken && <NewTaskAction set={set} taken={taken} />;
}

/** The action and its dialog, which closes when the action is no longer offered or the address is another. */
function NewTaskAction({ set, taken }: { readonly set: string; readonly taken: Taken }) {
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
  const button = useRef<HTMLButtonElement>(null);
  const onCreate = useCreate(set);
  return (
    <>
      <ConsoleButton
        ref={button}
        look="draft"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
      >
        <Icon name="draft" />
        {newTaskLabel(set)}
      </ConsoleButton>
      {open && (
        <NewTaskDialog
          set={set}
          taken={taken}
          onCreate={onCreate}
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

/**
 * Creates a task and, once the draft holds it, goes to its Code tab, or only says so to whoever left the list
 * meanwhile; or says why the draft does not hold it.
 */
function useCreate(set: string) {
  const say = useSay();
  return (name: string, kind: Kind) => {
    const task = fullName(set, name);
    const from = location.hash;
    createFiles(newFiles(task, kind)).then(
      () => {
        if (location.hash !== from) {
          say(createdText(task), "draft");
          return;
        }
        created(task);
        location.hash = codeHash(task);
      },
      (error: unknown) => {
        say(refusedCreation(task, error), "info");
      },
    );
  };
}
