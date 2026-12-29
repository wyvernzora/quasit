import { useEffect, useId, useLayoutEffect, useRef } from "react";

import { ConsoleButton } from "../../controls/button.js";

import { type Dialog, useFlight } from "./store.js";
import { dialogWords } from "./words.js";

/**
 * From a publish or a rebase until what it came to is read, a modal dialog that holds the page still: nothing behind it
 * can be typed in, pressed or reached, so the draft cannot change under the request. Escape does not close it.
 */
export function FlightDialog() {
  const { dialog } = useFlight();
  return dialog && <BlockingDialog dialog={dialog} />;
}

function BlockingDialog({ dialog }: { readonly dialog: Dialog }) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  const { title, body } = dialogWords(dialog);
  const reading = "reading" in dialog && dialog.reading;
  useLayoutEffect(() => {
    const shown = box.current;
    shown?.showModal();
    return () => {
      shown?.close();
    };
  }, []);
  // A button that turns off or goes would leave the focus on the page behind.
  useEffect(() => {
    (box.current?.querySelector<HTMLElement>("button:enabled") ?? box.current)?.focus();
  }, [dialog.kind, reading]);
  return (
    <dialog
      ref={box}
      tabIndex={-1}
      aria-labelledby={id}
      // Chrome closes a dialog on a second Escape though `cancel` is prevented, but not one that nothing may close.
      closedby="none"
      onCancel={event => {
        event.preventDefault();
      }}
      className="m-auto max-w-[420px] rounded-md border-[1.5px] border-draft bg-card p-4 [overflow-wrap:anywhere] text-foreground outline-none backdrop:bg-black/30"
    >
      <div id={id} aria-live="polite" className="flex flex-col gap-2">
        <strong>{title}</strong>
        {body !== undefined && <span>{body}</span>}
      </div>
      {("again" in dialog || "close" in dialog) && dialogButtons(dialog)}
    </dialog>
  );
}

/** What the dialog offers, off while a read it began is in flight. */
const dialogButtons = (dialog: Extract<Dialog, { again: () => void } | { close: () => void }>) => {
  const reading = "reading" in dialog && dialog.reading;
  return (
    <div className="mt-3 flex gap-2">
      {"again" in dialog && (
        <ConsoleButton look="publish" disabled={reading} onClick={dialog.again}>
          {dialog.kind === "unread" ? "Try again" : "Check again"}
        </ConsoleButton>
      )}
      {"close" in dialog && (
        <ConsoleButton disabled={reading} onClick={dialog.close}>
          Close
        </ConsoleButton>
      )}
    </div>
  );
};
