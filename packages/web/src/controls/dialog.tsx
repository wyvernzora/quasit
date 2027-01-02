import { type ComponentProps, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { cn } from "../components/ui/utils.js";

import { ConsoleButton } from "./button.js";

type ButtonProps = Pick<ComponentProps<typeof ConsoleButton>, "look" | "small" | "children"> & {
  /** The dialog, which `close` takes away. */
  readonly dialog: (close: () => void) => ReactNode;
};

/** Calls `leave` at another address: a screen can stay mounted there, and a dialog over it unseen take every click. */
export function useLeave(leave: () => void) {
  useEffect(() => {
    addEventListener("hashchange", leave);
    return () => {
      removeEventListener("hashchange", leave);
    };
  }, []);
}

/** A button that opens a dialog, and has the focus again once that is closed. */
export function DialogButton({ dialog, ...props }: ButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useLeave(() => {
    setIsOpen(false);
  });
  const close = () => {
    // Nothing behind an open dialog can take the focus.
    flushSync(() => {
      setIsOpen(false);
    });
    button.current?.focus();
  };
  return (
    <>
      <ConsoleButton
        {...props}
        ref={button}
        aria-haspopup="dialog"
        onClick={() => {
          setIsOpen(true);
        }}
      />
      {isOpen && dialog(close)}
    </>
  );
}

interface FormDialogProps {
  readonly title: string;
  readonly className?: string;
  readonly onSubmit: () => void;
  /** Hears of the dialog closed by Escape. */
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** A form over the page, which waits behind it. */
export function FormDialog({ title, className, onSubmit, onClose, children }: FormDialogProps) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    box.current?.showModal();
  }, []);
  return (
    <dialog
      ref={box}
      aria-labelledby={id}
      onClose={onClose}
      className={cn(
        "m-auto w-[420px] rounded-lg border bg-card px-3.5 py-3 text-foreground backdrop:bg-black/30",
        className,
      )}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={event => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <h2 id={id} className="text-[14px] font-bold [overflow-wrap:anywhere]">
          {title}
        </h2>
        {children}
      </form>
    </dialog>
  );
}
