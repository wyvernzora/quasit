import { type RefObject, useRef, useState } from "react";

import { ConsoleButton } from "../controls/button.js";
import { useSay } from "../controls/toast.js";

import { ownFiles } from "./overlay.js";
import { revertTask, useDraftState } from "./store.js";
import { revertTaskWords } from "./words.js";
import { RevertConfirm } from "./revert-confirm.js";

interface Props {
  readonly task: { readonly name: string; readonly path: string };
  /** The directories of Published's tasks, which with those the draft adds decide which files are the task's. */
  readonly published: readonly string[];
  readonly className?: string;
}

/** Once the button is gone with what it reverted: the editor of the task's code, else the task page's tab in view. */
function focusNearest() {
  requestAnimationFrame(() => {
    const editor = document.querySelector<HTMLElement>(".cm-content");
    (editor ?? document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus();
  });
}

/**
 * Revert task, while the draft holds a file of the task's own: it asks first, then reverts every one of them in the
 * draft as it is read, and says so once that is stored. Focus goes back to the button after Cancel.
 */
export function RevertTask({ task, published, className }: Props) {
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const say = useSay();
  const count = ownFiles(useDraftState().files, task.path, published).length;
  if (count === 0) {
    return null;
  }
  const words = revertTaskWords(task.name, count);
  return (
    <>
      {revertTaskButton(button, className, () => {
        setAsking(true);
      })}
      {asking && (
        <RevertConfirm
          words={words}
          label="Revert task"
          className="mb-1.5 basis-full font-normal text-foreground"
          onConfirm={() => {
            revertTask(task.path, published, () => {
              say(words.done);
            });
            setAsking(false);
            focusNearest();
          }}
          onCancel={() => {
            setAsking(false);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}

/** The Revert task button, which asks first. */
function revertTaskButton(
  button: RefObject<HTMLButtonElement | null>,
  className: string | undefined,
  onAsk: () => void,
) {
  return (
    <ConsoleButton ref={button} small className={className} onClick={onAsk}>
      Revert task
    </ConsoleButton>
  );
}
