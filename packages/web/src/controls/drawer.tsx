import { type ReactNode, useId, useLayoutEffect, useRef } from "react";

import { ConsoleButton } from "./button.js";
import { fieldId } from "./field-id.js";
import { Icon } from "./icon.js";

/** The drawer as the modal dialog that it is while it is mounted, the focus in the field with this key if one is given. */
function useModal(focus: string | undefined) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const shown = dialog.current;
    shown?.showModal();
    if (focus !== undefined) {
      document.getElementById(fieldId(focus))?.focus();
    }
    return () => {
      shown?.close();
    };
  }, []);
  return dialog;
}

interface Props {
  readonly title: string;
  /** The key of the field that has the focus at first, if not the close button. */
  readonly focus?: string | undefined;
  /** Whether it stays when the browser closes it, as it does on a second Escape. */
  readonly isHeld?: boolean;
  /** Hears of its close button and of Escape, and takes it away if it can go. */
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/**
 * A drawer at the window's right edge, as the design draws it: a modal `<dialog>`, so the focus moves into it when it
 * opens, stays there, and goes back to what had it when it closes.
 */
export function Drawer({ title, focus, isHeld = false, onClose, children }: Props) {
  const dialog = useModal(focus);
  const id = useId();
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (isHeld) {
          dialog.current?.showModal();
        } else {
          onClose();
        }
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-[420px] max-w-full flex-col border-0 border-l border-field bg-card p-0 text-foreground shadow-[-12px_0_32px_rgba(20,23,28,.16)] backdrop:bg-transparent open:flex"
    >
      <div className="flex items-center gap-2 border-b border-hairline px-4 py-3.5">
        <h2 id={id} className="min-w-0 flex-1 text-[16px] font-bold [overflow-wrap:anywhere]">
          {title}
        </h2>
        <ConsoleButton small aria-label="Close panel" onClick={onClose}>
          <Icon name="x" />
        </ConsoleButton>
      </div>
      {children}
    </dialog>
  );
}
